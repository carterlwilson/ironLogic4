import { useState } from 'react';
import { Container, Title, Stack, Tabs, Center, Loader, Alert, SegmentedControl, Button } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import type { AddTemplateTimeslotRequest } from '@ironlogic4/shared';
import { useAuth } from '../../providers/AuthProvider';
import { useClientDirectory } from '../../hooks/useClientDirectory';
import { useCoachTemplate } from '../../hooks/useCoachTemplate';
import { useCoachActiveSchedule } from '../../hooks/useCoachActiveSchedule';
import { useCoachNames } from '../../hooks/useCoachNames';
import type { FlatCoachTimeslot } from '../../utils/coachScheduleUtils';
import { CoachSlotList } from './CoachSlotList';
import { AddClientModal } from './AddClientModal';
import { EditClassModal } from './EditClassModal';

type ScheduleSource = 'template' | 'active';

export function CoachScheduleView() {
  const { clients, clientMap, loading: clientsLoading } = useClientDirectory();
  const { user } = useAuth();
  const isGymAdmin = !!user?.isGymAdmin;
  const [showAll, setShowAll] = useState(false);
  const { coachNames, error: coachesError } = useCoachNames(isGymAdmin);
  const template = useCoachTemplate(clientMap, showAll);
  const active = useCoachActiveSchedule(clientMap, showAll);

  const [addModal, setAddModal] = useState<{ slot: FlatCoachTimeslot; source: ScheduleSource } | null>(null);

  // slot is null when adding a class to the template
  const [editModal, setEditModal] = useState<{ slot: FlatCoachTimeslot | null; source: ScheduleSource } | null>(null);

  const openAddModal = (slot: FlatCoachTimeslot, source: ScheduleSource) => {
    setAddModal({ slot, source });
  };

  const closeAddModal = () => setAddModal(null);

  const handleSelectClient = async (clientId: string) => {
    if (!addModal) return;
    const hook = addModal.source === 'template' ? template : active;
    await hook.addClient(addModal.slot, clientId);
    closeAddModal();
  };

  const handleSaveClass = async (data: AddTemplateTimeslotRequest) => {
    if (!editModal) return;
    const { slot, source } = editModal;
    const { dayOfWeek: _dayOfWeek, ...details } = data;
    const saved = !slot
      ? await template.addTimeslot(data)
      : source === 'template'
        ? await template.updateTimeslot(slot, details)
        : await active.updateTimeslot(slot, { coachIds: data.coachIds, location: data.location });
    if (saved) setEditModal(null);
  };

  const handleDeleteClass = async () => {
    if (editModal?.slot && (await template.deleteTimeslot(editModal.slot))) setEditModal(null);
  };

  const showLoading =
    clientsLoading && template.loading && active.loading &&
    template.slots.length === 0 && active.slots.length === 0;

  return (
    <Container size="sm" py="md">
      <Stack gap="lg">
        <Title order={1}>Schedule</Title>

        {(template.error || active.error || coachesError) && (
          <Alert color="red" title="Error">
            {template.error || active.error || coachesError}
          </Alert>
        )}

        {isGymAdmin && (
          <SegmentedControl
            fullWidth
            value={showAll ? 'all' : 'mine'}
            onChange={(value) => setShowAll(value === 'all')}
            data={[
              { value: 'mine', label: 'My classes' },
              { value: 'all', label: 'All classes' },
            ]}
          />
        )}

        {showLoading ? (
          <Center py="xl">
            <Loader />
          </Center>
        ) : (
          <Tabs defaultValue="template">
            <Tabs.List grow mb="md">
              <Tabs.Tab value="template">Weekly Template</Tabs.Tab>
              <Tabs.Tab value="active">Active Schedule</Tabs.Tab>
            </Tabs.List>

            <Tabs.Panel value="template">
              {showAll && template.hasTemplate && (
                <Button
                  variant="light"
                  fullWidth
                  mb="md"
                  leftSection={<IconPlus size={16} />}
                  onClick={() => setEditModal({ slot: null, source: 'template' })}
                >
                  Add Class
                </Button>
              )}
              <CoachSlotList
                slots={template.slots}
                actionLoading={template.actionLoading}
                onAddClient={(slot) => openAddModal(slot, 'template')}
                onRemoveClient={(slot, clientId) => template.removeClient(slot, clientId)}
                coachNames={showAll ? coachNames : undefined}
                onEditSlot={showAll ? (slot) => setEditModal({ slot, source: 'template' }) : undefined}
                emptyMessage={
                  showAll ? 'No classes on the weekly template yet' : "You don't coach any timeslots on the weekly template yet"
                }
              />
            </Tabs.Panel>

            <Tabs.Panel value="active">
              <CoachSlotList
                slots={active.slots}
                actionLoading={active.actionLoading}
                onAddClient={(slot) => openAddModal(slot, 'active')}
                onRemoveClient={(slot, clientId) => active.removeClient(slot, clientId)}
                coachNames={showAll ? coachNames : undefined}
                onEditSlot={showAll ? (slot) => setEditModal({ slot, source: 'active' }) : undefined}
                emptyMessage={
                  showAll ? 'No classes on the active schedule yet' : "You don't coach any timeslots on the active schedule yet"
                }
              />
            </Tabs.Panel>
          </Tabs>
        )}
      </Stack>

      <AddClientModal
        opened={addModal !== null}
        onClose={closeAddModal}
        onSelect={handleSelectClient}
        clients={clients}
        loading={addModal ? ((addModal.source === 'template' ? template.actionLoading : active.actionLoading)[addModal.slot.timeslotId] ?? false) : false}
        alreadyAssignedIds={addModal ? addModal.slot.assignedClients.map((c) => c.id) : []}
      />

      {editModal && (
        <EditClassModal
          slot={editModal.slot}
          source={editModal.source}
          coachNames={coachNames}
          saving={template.saving || active.saving}
          onSave={handleSaveClass}
          onDelete={handleDeleteClass}
          onClose={() => setEditModal(null)}
        />
      )}
    </Container>
  );
}
