import { Router } from 'express';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { LoginSchema } from '@ironlogic4/shared/schemas/auth';
import { User } from '../models/User.js';
import { linkingPage } from '../mcp/linkingPage.js';
import { McpAuthorizationCode } from '../models/McpAuthorizationCode.js';
import { McpConnection } from '../models/McpConnection.js';
import { McpRefreshToken } from '../models/McpRefreshToken.js';
import { McpClient } from '../models/McpClient.js';
import { activeMcpConnection, authorizationSchema, digest, eligibleMcpUser, findClient, issueMcpToken, matchesAuthorization, matchesSecret, mcpScope, oauthConfig, scopeSchema } from '../mcp/oauth.js';

const router = Router();
const nonceCookie = '__Host-mcp-link';
const cookieOptions = { secure: true, httpOnly: true, sameSite: 'lax' as const, path: '/' };
const scopes = [mcpScope, 'offline_access'];
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 10,
  message: { error: 'Too many linking attempts. Please try again later.' },
});

router.get('/.well-known/oauth-protected-resource/mcp', (_req, res) => {
  const config = oauthConfig();
  if (!config) { res.status(503).json({ error: 'MCP OAuth is not configured' }); return; }
  res.json({ resource: config.resource, authorization_servers: [config.origin], scopes_supported: scopes, bearer_methods_supported: ['header'] });
});

router.get('/.well-known/oauth-authorization-server', (_req, res) => {
  const config = oauthConfig();
  if (!config) { res.status(503).json({ error: 'MCP OAuth is not configured' }); return; }
  res.json({
    issuer: config.origin,
    authorization_endpoint: `${config.origin}/oauth/authorize`, token_endpoint: `${config.origin}/oauth/token`,
    response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['client_secret_post', 'none'],
    scopes_supported: scopes, authorization_response_iss_parameter_supported: true,
    ...(config.registrationRedirectUris.length ? { registration_endpoint: `${config.origin}/oauth/register` } : {}),
  });
});

const registrationSchema = z.object({
  redirect_uris: z.array(z.string()).min(1).max(10),
  client_name: z.string().max(200).optional(),
  token_endpoint_auth_method: z.string().optional(),
});
const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30,
  message: { error: 'Too many registration attempts. Please try again later.' },
});

// Dynamic client registration (RFC 7591), limited to allowlisted redirect URIs so a
// registered client cannot send authorization codes anywhere else.
router.post('/oauth/register', registerLimiter, async (req, res) => {
  const config = oauthConfig();
  if (!config || !config.registrationRedirectUris.length) { res.status(404).json({ error: 'Registration is not enabled' }); return; }
  res.setHeader('Cache-Control', 'no-store');
  const input = registrationSchema.safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: 'invalid_client_metadata' }); return; }
  const redirectUris = [...new Set(input.data.redirect_uris)];
  if (!redirectUris.every(uri => config.registrationRedirectUris.includes(uri))) {
    res.status(400).json({ error: 'invalid_redirect_uri', error_description: 'Redirect URI is not allowed' }); return;
  }
  // Public clients rely on PKCE; any other requested method gets a client_secret_post secret.
  const authMethod = input.data.token_endpoint_auth_method === 'none' ? 'none' : 'client_secret_post';
  const clientId = crypto.randomBytes(16).toString('base64url');
  const clientSecret = authMethod === 'none' ? undefined : crypto.randomBytes(32).toString('base64url');
  try {
    await McpClient.create({ clientId, secretHash: clientSecret ? digest(clientSecret) : null, redirectUris, clientName: input.data.client_name ?? null });
  } catch {
    res.status(500).json({ error: 'server_error' }); return;
  }
  res.status(201).json({
    client_id: clientId, client_id_issued_at: Math.floor(Date.now() / 1000),
    ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
    redirect_uris: redirectUris, token_endpoint_auth_method: authMethod,
    grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
    ...(input.data.client_name ? { client_name: input.data.client_name } : {}),
  });
});

router.get('/oauth/authorize', async (req, res) => {
  const config = oauthConfig();
  if (!config) { res.status(503).json({ error: 'MCP OAuth is not configured' }); return; }
  const input = authorizationSchema.safeParse(req.query);
  if (!input.success || !await matchesAuthorization(input.data, config).catch(() => false)) {
    res.status(400).json({ error: 'invalid_request' }); return;
  }
  const nonce = crypto.randomBytes(32).toString('base64url');
  const transaction = jwt.sign({ authorization: input.data, nonceHash: digest(nonce) }, config.secret, {
    algorithm: 'HS256', issuer: config.origin, audience: 'mcp-link', expiresIn: '5m',
  });
  res.cookie(nonceCookie, nonce, { ...cookieOptions, maxAge: 5 * 60 * 1000 });
  linkingPage(res, transaction, input.data.redirect_uri, input.data.scope.includes('offline_access'));
});

router.post('/oauth/authorize', loginLimiter, async (req, res) => {
  const config = oauthConfig();
  if (!config) { res.status(503).json({ error: 'MCP OAuth is not configured' }); return; }
  res.setHeader('Cache-Control', 'no-store');
  let input: z.infer<typeof authorizationSchema>;
  try {
    if (req.headers.origin && req.headers.origin !== config.origin) throw new Error('Invalid origin');
    if (req.headers['sec-fetch-site'] === 'cross-site') throw new Error('Cross-origin submission');
    const transaction = jwt.verify(req.body.transaction, config.secret, { algorithms: ['HS256'], issuer: config.origin, audience: 'mcp-link' });
    if (typeof transaction !== 'object') throw new Error('Invalid transaction');
    input = authorizationSchema.parse(transaction.authorization);
    const nonce = req.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(`${nonceCookie}=`))?.slice(nonceCookie.length + 1);
    if (!nonce || typeof transaction.nonceHash !== 'string' || !matchesSecret(digest(nonce), transaction.nonceHash) || !await matchesAuthorization(input, config)) {
      throw new Error('Invalid browser binding');
    }
  } catch {
    res.status(400).json({ error: 'Invalid or expired linking request. Start linking again.' }); return;
  }
  const persistent = input.scope.includes('offline_access');
  const credentials = LoginSchema.safeParse(req.body);
  if (!credentials.success || req.body.consent !== 'yes') {
    linkingPage(res.status(400), req.body.transaction, input.redirect_uri, persistent, 'Enter your email and password and authorize scheduling access.'); return;
  }
  try {
    const user = await User.findOne({ email: credentials.data.email }).select('+password');
    if (!user || !await user.comparePassword(credentials.data.password) || user.status === 'invited' || !config.allowedUserIds.includes(user.id)) {
      linkingPage(res.status(401), req.body.transaction, input.redirect_uri, persistent, 'Unable to link with these credentials.'); return;
    }
    const code = crypto.randomBytes(32).toString('base64url');
    await McpAuthorizationCode.create({
      hash: digest(code), userId: user.id, clientId: input.client_id, redirectUri: input.redirect_uri,
      challenge: input.code_challenge, resource: config.resource, scope: input.scope,
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    });
    const redirect = new URL(input.redirect_uri);
    redirect.searchParams.set('code', code);
    redirect.searchParams.set('state', input.state);
    redirect.searchParams.set('iss', config.origin);
    res.clearCookie(nonceCookie, cookieOptions);
    res.redirect(303, redirect.toString());
  } catch {
    linkingPage(res.status(500), req.body.transaction, input.redirect_uri, persistent, 'Unable to complete linking. Please try again.');
  }
});

const clientFields = { client_id: z.string(), client_secret: z.string().optional(), resource: z.string() };
const tokenSchema = z.discriminatedUnion('grant_type', [
  z.object({ ...clientFields, grant_type: z.literal('authorization_code'), code: z.string().min(1), redirect_uri: z.string(), code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/) }),
  z.object({ ...clientFields, grant_type: z.literal('refresh_token'), refresh_token: z.string().min(1), scope: scopeSchema.optional() }),
]);

async function newRefreshToken(connectionId: string, expiresAt: Date) {
  const token = crypto.randomBytes(64).toString('base64url');
  await McpRefreshToken.create({ hash: digest(token), connectionId, expiresAt });
  return token;
}

router.post('/oauth/token', async (req, res) => {
  const config = oauthConfig();
  if (!config) { res.status(503).json({ error: 'MCP OAuth is not configured' }); return; }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  const input = tokenSchema.safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: 'invalid_request' }); return; }
  const args = input.data;
  let client;
  try { client = await findClient(args.client_id, config); } catch { res.status(500).json({ error: 'server_error' }); return; }
  if (!client || !client.verifySecret(args.client_secret)) {
    res.status(401).json({ error: 'invalid_client' }); return;
  }
  if (args.resource !== config.resource || (args.grant_type === 'authorization_code' && !client.redirectUris.includes(args.redirect_uri))) {
    res.status(400).json({ error: 'invalid_grant' }); return;
  }
  let connectionId: string | undefined;
  try {
    let connection;
    if (args.grant_type === 'authorization_code') {
      const code = await McpAuthorizationCode.findOneAndDelete({
        hash: digest(args.code), clientId: args.client_id, redirectUri: args.redirect_uri,
        resource: args.resource, challenge: digest(args.code_verifier), userId: { $in: config.allowedUserIds },
        expiresAt: { $gt: new Date() },
      });
      if (!code || !await eligibleMcpUser(code.userId, config)) { res.status(400).json({ error: 'invalid_grant' }); return; }
      const scope = scopeSchema.parse(code.scope);
      const persistent = scope.includes('offline_access');
      connection = await McpConnection.create({
        userId: code.userId, clientId: args.client_id, resource: config.resource, scope,
        expiresAt: new Date(Date.now() + (persistent ? 365 * 24 * 60 * 60 : 1800) * 1000),
      });
      connectionId = connection.id;
    } else {
      const token = await McpRefreshToken.findOne({ hash: digest(args.refresh_token), expiresAt: { $gt: new Date() } });
      if (!token) { res.status(400).json({ error: 'invalid_grant' }); return; }
      connection = await activeMcpConnection(token.connectionId, config);
      if (!connection || connection.clientId !== args.client_id || !await eligibleMcpUser(connection.userId, config) || !connection.scope.includes('offline_access') || (args.scope && args.scope !== connection.scope)) {
        res.status(400).json({ error: 'invalid_grant' }); return;
      }
      connectionId = connection.id;
      const consumed = await McpRefreshToken.findOneAndUpdate({ _id: token._id, consumedAt: null, expiresAt: { $gt: new Date() } }, { $set: { consumedAt: new Date() } });
      if (!consumed) {
        await McpConnection.updateOne({ _id: connectionId }, { $set: { revokedAt: new Date() } });
        res.status(400).json({ error: 'invalid_grant' }); return;
      }
    }
    const refreshToken = connection.scope.includes('offline_access') ? await newRefreshToken(connection.id, connection.expiresAt) : undefined;
    // Recheck after rotation: a concurrent replay may have revoked the connection.
    if (!await activeMcpConnection(connection.id, config, connection.userId)) {
      res.status(400).json({ error: 'invalid_grant' }); return;
    }
    const accessToken = issueMcpToken(connection.userId, config, {
      id: connection._id.toString(), scope: connection.scope, expiresAt: connection.expiresAt,
    });
    const expiresIn = (jwt.decode(accessToken) as jwt.JwtPayload).exp! - Math.floor(Date.now() / 1000);
    res.json({ access_token: accessToken, token_type: 'Bearer', expires_in: expiresIn, scope: connection.scope,
      ...(refreshToken ? { refresh_token: refreshToken } : {}) });
  } catch {
    if (connectionId) {
      try { await McpConnection.updateOne({ _id: connectionId }, { $set: { revokedAt: new Date() } }); } catch { /* Database failures also prevent access checks. */ }
    }
    res.status(500).json({ error: 'server_error' });
  }
});

export default router;
