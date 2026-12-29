import { create } from 'zustand';
import type { Capabilities, Role } from './roles.js';

export type User = {
  id: string;
  email: string;
  name: string;
  role: Role;
  capabilities: Capabilities;
};
export type AppConfig = {
  allowSignup: boolean;
  needsSignupCode?: boolean;
  /** The address in links for other people. This page may be open at another one. */
  shareOrigin?: string;
  demoAutoLogin?: boolean;
  /** People can sign in with their VTC account too. */
  vtcSignIn?: boolean;
  /** The largest picture the server accepts, in bytes. */
  maxImageBytes?: number;
};
type AppState = {
  user: User | null;
  config: AppConfig;
  setUser: (user: User | null) => void;
  setConfig: (config: AppConfig) => void;
};

export const useAppStore = create<AppState>((set) => ({
  user: null,
  config: { allowSignup: true },
  setUser: (user) => set({ user }),
  setConfig: (config) => set({ config }),
}));
