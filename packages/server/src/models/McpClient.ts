import mongoose from 'mongoose';

// OAuth clients registered through dynamic client registration (RFC 7591).
const schema = new mongoose.Schema({
  clientId: { type: String, required: true, unique: true },
  // SHA-256 digest of the client secret; null for public clients that rely on PKCE alone.
  secretHash: { type: String, default: null },
  redirectUris: { type: [String], required: true },
  clientName: { type: String, default: null },
}, { timestamps: true });

export const McpClient = mongoose.model('McpClient', schema);
