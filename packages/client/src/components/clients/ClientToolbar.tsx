import { Group, TextInput, Button, SegmentedControl } from '@mantine/core';
import { IconSearch, IconPlus } from '@tabler/icons-react';
import type { TrialFilter } from '../../hooks/useClientSearch';

interface ClientToolbarProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  trialFilter: TrialFilter;
  onTrialFilterChange: (value: TrialFilter) => void;
  onAddClient: () => void;
}

export function ClientToolbar({ searchQuery, onSearchChange, trialFilter, onTrialFilterChange, onAddClient }: ClientToolbarProps) {
  return (
    <Group justify="space-between" mb="md">
      <TextInput
        placeholder="Search by name or email..."
        leftSection={<IconSearch size={16} />}
        value={searchQuery}
        onChange={(e) => onSearchChange(e.currentTarget.value)}
        style={{ flex: 1, maxWidth: 400 }}
      />

      <SegmentedControl
        value={trialFilter}
        onChange={(value) => onTrialFilterChange(value as TrialFilter)}
        data={[
          { value: 'all', label: 'All' },
          { value: 'trial', label: 'Trial' },
          { value: 'member', label: 'Members' },
        ]}
      />

      <Button
        leftSection={<IconPlus size={16} />}
        color="green"
        onClick={onAddClient}
      >
        Add Client
      </Button>
    </Group>
  );
}