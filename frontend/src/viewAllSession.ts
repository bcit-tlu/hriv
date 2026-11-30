// Admin view-all opt-in (#1985): an in-memory per-user slot shared between
// BoardsPage (reads/writes the toggle) and AuthContext (clears it through
// clearUserStorage). Surviving module scope keeps the opt-in across page
// remounts — Browser Back restores it — while logout, session expiry and
// account switches all clear it via the shared storage-clear path.
let viewAllSession: { userId: number; on: boolean } | null = null

export function readViewAllSession(userId: number | undefined): boolean {
  return viewAllSession != null && viewAllSession.userId === userId ? viewAllSession.on : false
}

export function writeViewAllSession(userId: number, on: boolean): void {
  viewAllSession = { userId, on }
}

export function clearViewAllSession(): void {
  viewAllSession = null
}
