/**
 * SessionSerializer — a session's security fields come from the database on
 * every request, and a user who may no longer sign in is signed out.
 */
import { SessionSerializer } from './session.serializer';

const stored = {
  id: 'u1',
  email: 'ana@example.com',
  name: 'Ana',
  role: 'ADMIN',
  organization_id: 'org-old',
  is_org_admin: true,
  is_active: true,
} as any;

function deserialize(access: unknown) {
  const authService = {
    sessionAccess:
      access instanceof Error
        ? jest.fn().mockRejectedValue(access)
        : jest.fn().mockResolvedValue(access),
  };
  const serializer = new SessionSerializer(authService as any);
  return new Promise<{ err: unknown; user: unknown; calls: jest.Mock }>(
    (resolve) => {
      void serializer.deserializeUser(stored, (err, user) =>
        resolve({ err, user, calls: authService.sessionAccess }),
      );
    },
  );
}

describe('SessionSerializer.deserializeUser', () => {
  it("applies the user's current role and organization", async () => {
    const { err, user, calls } = await deserialize({
      role: 'USER',
      organization_id: 'org1',
      is_org_admin: false,
      is_active: true,
    });
    expect(calls).toHaveBeenCalledWith('u1');
    expect(err).toBeNull();
    expect(user).toEqual({
      ...stored,
      role: 'USER',
      organization_id: 'org1',
      is_org_admin: false,
    });
  });

  it('signs out a user who may no longer sign in', async () => {
    const { err, user } = await deserialize(null);
    expect(err).toBeNull();
    expect(user).toBeNull();
  });

  it('fails the request when the check itself fails', async () => {
    const { err, user } = await deserialize(new Error('db down'));
    expect(err).toBeInstanceOf(Error);
    expect(user).toBeNull();
  });
});
