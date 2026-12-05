import type { Case } from '@prisma/client';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string | null;
  role: string;
}

declare global {
  namespace Express {
    interface Request {
      /** Posé par `requireAuth` ; les routes derrière ce middleware peuvent s'y fier. */
      user: AuthUser;
      /** Posés par `requireCaseAccess`. */
      case: Case;
      caseRole: string;
    }
  }
}
