/**
 * Dashboard Profile Server Actions
 *
 * TODO: Reimplement using createIdentityServices()
 *
 * The backend updateMyProfile function was removed from exports because it uses
 * ServiceContainer with @ imports that break Turbopack bundling.
 *
 * Implementation approach:
 * 1. Import createIdentityServices from @findeg/identity
 * 2. Call appropriate service method
 * 3. Handle session and error management
 */

'use server';

import { getSession } from '@lib/session';
import { createIdentityServices } from '@findeg/identity';
import { revalidatePath } from 'next/cache';
import { getErrorMessage } from '@lib/type-guards';

/**
 * Server Action: Update current user's profile
 *
 * @param formData - Form data with firstName and lastName
 */
export async function updateMyProfileAction(
  formData: FormData,
): Promise<{ success?: boolean; error?: string }> {
  try {
    const session = await getSession();
    if (!session?.userId) {
      throw new Error('Not authenticated');
    }

    const firstName = formData.get('firstName') as string;
    const lastName = formData.get('lastName') as string;

    if (!firstName || !lastName) {
      throw new Error('First name and last name are required');
    }

    // 1. Update backend profile (opaque sessions re-read live user fields per request).
    const { adminUsers } = createIdentityServices();
    await adminUsers.updateAdmin(session.userId, {
      firstName,
      lastName,
    });

    // 2. Revalidate path to update UI
    revalidatePath('/', 'layout');

    return { success: true };
  } catch (error: unknown) {
    console.error('[updateMyProfileAction] Error:', error);
    return { success: false, error: getErrorMessage(error) };
  }
}
