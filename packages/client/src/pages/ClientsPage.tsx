import { Container, Title, Text, Stack, Group } from '@mantine/core';
import { IconUsers } from '@tabler/icons-react';
import { useAuth } from '../providers/AuthProvider';
import { Navigate } from 'react-router-dom';
import React, { useMemo } from 'react';
import type { User } from '@ironlogic4/shared/types/users';
import { useClientManagement } from '../hooks/useClientManagement';
import { useClientSearch, type TrialFilter } from '../hooks/useClientSearch';
import { useProgramList } from '../hooks/usePrograms';
import { ClientToolbar } from '../components/clients/ClientToolbar';
import { ClientTable } from '../components/clients/ClientTable';
import { AddClientModal } from '../components/clients/AddClientModal';
import { EditClientModal } from '../components/clients/EditClientModal';
import { DeleteClientModal } from '../components/clients/DeleteClientModal';

export function ClientsPage() {
  const { user } = useAuth();

  // Only owners and coaches can access
  if (user?.role !== 'owner' && user?.role !== 'coach') {
    return <Navigate to="/dashboard" replace />;
  }

  const {
    clients,
    loading,
    pagination,
    isAddModalOpen,
    isEditModalOpen,
    isDeleteModalOpen,
    selectedClient,
    openAddModal,
    openEditModal,
    openDeleteModal,
    closeModals,
    createClient,
    updateClient,
    deleteClient,
    loadClients,
  } = useClientManagement();

  const {
    searchQuery,
    setSearchQuery,
    trialFilter,
    setTrialFilter,
    currentPage,
    setCurrentPage,
    pageSize,
    setPageSize,
    resetSearch,
  } = useClientSearch();

  // Fetch all programs for the gym to create a program name dictionary
  const { data: programsData } = useProgramList(
    user?.gymId ? { gymId: user.gymId } : {}
  );

  // Create program name dictionary for efficient lookup
  const programNameMap = useMemo(() => {
    if (!programsData?.data) return {};
    return programsData.data.reduce((acc, program) => {
      acc[program.id] = program.name;
      return acc;
    }, {} as Record<string, string>);
  }, [programsData]);

  // Load clients when search params change
  React.useEffect(() => {
    if (user?.gymId) {
      loadClients({
        search: searchQuery,
        isTrial: trialFilter === 'all' ? undefined : trialFilter === 'trial',
        page: currentPage,
        limit: pageSize,
        gymId: user.gymId,
      });
    }
  }, [searchQuery, trialFilter, currentPage, pageSize, user?.gymId]);

  // Converting or deleting the last client on a page can leave that page past the end
  React.useEffect(() => {
    if (pagination && currentPage > Math.max(1, pagination.totalPages)) {
      setCurrentPage(Math.max(1, pagination.totalPages));
    }
  }, [pagination]);

  const handlePageChange = (newPage: number) => {
    setCurrentPage(newPage);
  };

  const handlePageSizeChange = (newSize: number) => {
    setPageSize(newSize);
    setCurrentPage(1);
  };

  const handleTrialFilterChange = (filter: TrialFilter) => {
    setTrialFilter(filter);
    setCurrentPage(1);
  };

  const handleDeleteClient = async (client: User) => {
    await deleteClient(client.id);
  };

  const hasFilters = searchQuery.length > 0 || trialFilter !== 'all';

  return (
    <Container size="xl" py="xl">
      <Stack gap="xl">
        <Group gap="sm">
          <IconUsers size={32} color="#22c55e" />
          <Title order={1}>Client Management</Title>
        </Group>

        <Text size="lg" c="dimmed">
          Manage your clients and their benchmark records.
        </Text>

        <ClientToolbar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          trialFilter={trialFilter}
          onTrialFilterChange={handleTrialFilterChange}
          onAddClient={openAddModal}
        />

        <ClientTable
          clients={clients}
          loading={loading}
          pagination={pagination}
          hasFilters={hasFilters}
          onEdit={openEditModal}
          onDelete={openDeleteModal}
          onPageChange={handlePageChange}
          onPageSizeChange={handlePageSizeChange}
          onAddClient={openAddModal}
          onClearFilters={resetSearch}
          programNameMap={programNameMap}
        />

        <AddClientModal
          opened={isAddModalOpen}
          onClose={closeModals}
          onSubmit={createClient}
          loading={loading}
          gymId={user?.gymId || ''}
        />

        <EditClientModal
          opened={isEditModalOpen}
          onClose={closeModals}
          client={selectedClient}
          onSubmit={updateClient}
          loading={loading}
        />

        <DeleteClientModal
          opened={isDeleteModalOpen}
          onClose={closeModals}
          client={selectedClient}
          onConfirm={handleDeleteClient}
          loading={loading}
        />
      </Stack>
    </Container>
  );
}