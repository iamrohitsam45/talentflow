import { configureStore, createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { Stage } from '@talentflow/shared-types';
import { useDispatch, useSelector } from 'react-redux';

/**
 * Redux holds client-only state: theme, layout, workspace and board selection.
 * Everything that comes from the server lives in TanStack Query.
 */
export type Theme = 'light' | 'dark' | 'system';
export type Workspace = 'candidate' | 'organization' | 'admin';
const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private browsing can block storage. The app works without it.
  }
};

const ui = createSlice({
  name: 'ui',
  initialState: {
    theme: (read('tf-theme') as Theme | null) ?? 'system',
    navOpen: false,
    organizationId: read('tf-org'),
  },
  reducers: {
    setTheme: (s, a: PayloadAction<Theme>) => void (s.theme = a.payload),
    setNavOpen: (s, a: PayloadAction<boolean>) => void (s.navOpen = a.payload),
    setOrganization: (s, a: PayloadAction<string | null>) => void (s.organizationId = a.payload),
  },
});
export interface BoardFilters {
  q: string;
  jobId: string;
  recruiterId: string;
}
const board = createSlice({
  name: 'board',
  initialState: {
    filters: { q: '', jobId: '', recruiterId: '' } as BoardFilters,
    selected: {} as Record<string, number>,
    showClosed: false,
    view: 'board' as 'board' | 'list',
  },
  reducers: {
    setFilters: (s, a: PayloadAction<Partial<BoardFilters>>) => {
      Object.assign(s.filters, a.payload);
      s.selected = {};
    },
    /** Selection keeps the version that was on screen, so a bulk move cannot overwrite newer changes. */
    toggleSelected: (s, a: PayloadAction<{ id: string; version: number }>) => {
      if (a.payload.id in s.selected) delete s.selected[a.payload.id];
      else s.selected[a.payload.id] = a.payload.version;
    },
    clearSelected: (s) => void (s.selected = {}),
    setShowClosed: (s, a: PayloadAction<boolean>) => void (s.showClosed = a.payload),
    setView: (s, a: PayloadAction<'board' | 'list'>) => void (s.view = a.payload),
  },
});

export const createStore = () => configureStore({ reducer: { ui: ui.reducer, board: board.reducer } });
export const store = createStore();
export type RootState = ReturnType<typeof store.getState>;
export const useAppDispatch = useDispatch.withTypes<typeof store.dispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
export const { setTheme, setNavOpen, setOrganization } = ui.actions;
export const { setFilters, toggleSelected, clearSelected, setShowClosed, setView } = board.actions;

const dark = window.matchMedia?.('(prefers-color-scheme: dark)');
const applyTheme = (t: Theme) =>
  document.documentElement.classList.toggle('dark', t === 'dark' || (t === 'system' && Boolean(dark?.matches)));
let last = store.getState().ui;
store.subscribe(() => {
  const now = store.getState().ui;
  if (now.theme !== last.theme) {
    write('tf-theme', now.theme);
    applyTheme(now.theme);
  }
  if (now.organizationId !== last.organizationId) write('tf-org', now.organizationId);
  last = now;
});
dark?.addEventListener('change', () => applyTheme(store.getState().ui.theme));
export const STAGE_TONES: Record<Stage, 'neutral' | 'brand' | 'good' | 'warn' | 'bad' | 'outline'> = {
  applied: 'neutral',
  under_review: 'neutral',
  shortlisted: 'brand',
  technical_interview: 'brand',
  managerial_interview: 'brand',
  hr_interview: 'brand',
  offer_extended: 'warn',
  hired: 'good',
  rejected: 'bad',
  withdrawn: 'outline',
};
