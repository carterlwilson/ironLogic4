import { useState, useCallback } from 'react';

export type TrialFilter = 'all' | 'trial' | 'member';

export interface UseClientSearchReturn {
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  trialFilter: TrialFilter;
  setTrialFilter: (filter: TrialFilter) => void;
  currentPage: number;
  setCurrentPage: (page: number) => void;
  pageSize: number;
  setPageSize: (size: number) => void;
  resetSearch: () => void;
}

const DEFAULT_PAGE_SIZE = 10;

export const useClientSearch = (): UseClientSearchReturn => {
  const [searchQuery, setSearchQuery] = useState('');
  const [trialFilter, setTrialFilter] = useState<TrialFilter>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const resetSearch = useCallback(() => {
    setSearchQuery('');
    setTrialFilter('all');
    setCurrentPage(1);
  }, []);

  return {
    searchQuery,
    setSearchQuery,
    trialFilter,
    setTrialFilter,
    currentPage,
    setCurrentPage,
    pageSize,
    setPageSize,
    resetSearch,
  };
};