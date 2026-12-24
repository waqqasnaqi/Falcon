import { createContext, useContext } from 'react';
import type { Access, Session } from '@falcon/shared';
export type SignedIn = Extract<Session, { state: 'signed-in' }>;
export const SessionContext = createContext<SignedIn | null>(null);
export const useSession = (): SignedIn => useContext(SessionContext)!;
export const useAccess = (): Access => useSession().access;
