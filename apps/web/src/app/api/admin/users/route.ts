import { NextResponse } from 'next/server';
import { getTenantDb, handleApiError, requireSuperAdmin } from '@/lib/rbac';
import {
  createClientLoginSchema,
  removeClientLoginSchema,
  updateClientLoginSchema,
} from '@/lib/schemas';
import {
  createClientLogin,
  loadAccessOverview,
  removeClientLogin,
  resetClientPassword,
  setViewerProjects,
} from '@/lib/user-admin';

/** Client login management. Super admin only; agency accounts are never changed here. */
export async function GET(req: Request) {
  try {
    await requireSuperAdmin(req);
    const { run } = await getTenantDb(req);
    return NextResponse.json(await run((tx) => loadAccessOverview(tx)));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    await requireSuperAdmin(req);
    const body = createClientLoginSchema.parse(await req.json());
    const { run } = await getTenantDb(req);
    const created = await run((tx) => createClientLogin(tx, body));
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    await requireSuperAdmin(req);
    const body = updateClientLoginSchema.parse(await req.json());
    const { run } = await getTenantDb(req);
    if (body.action === 'reset_password') {
      await run((tx) => resetClientPassword(tx, body));
    } else {
      await run((tx) => setViewerProjects(tx, body));
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: Request) {
  try {
    await requireSuperAdmin(req);
    const body = removeClientLoginSchema.parse(await req.json());
    const { run } = await getTenantDb(req);
    return NextResponse.json(await run((tx) => removeClientLogin(tx, body)));
  } catch (err) {
    return handleApiError(err);
  }
}
