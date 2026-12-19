import { createAccessControl } from 'better-auth/plugins/access';
import { defaultStatements } from 'better-auth/plugins/organization/access';
import type { AppRole } from '@seo/db';

export const ac = createAccessControl(defaultStatements);

export const agencySuperAdminRole = ac.newRole({
  organization: ['update', 'delete'],
  member: ['create', 'update', 'delete'],
  invitation: ['create', 'cancel'],
  team: ['create', 'update', 'delete'],
  ac: ['create', 'read', 'update', 'delete'],
});

export const agencyAnalystRole = ac.newRole({
  organization: [],
  member: [],
  invitation: [],
  team: [],
  ac: ['read'],
});

export const clientAdminRole = ac.newRole({
  organization: [],
  member: ['create'],
  invitation: ['create', 'cancel'],
  team: [],
  ac: ['read'],
});

export const clientViewerRole = ac.newRole({
  organization: [],
  member: [],
  invitation: [],
  team: [],
  ac: ['read'],
});

export const orgRoles = {
  agency_super_admin: agencySuperAdminRole,
  agency_analyst: agencyAnalystRole,
  client_admin: clientAdminRole,
  client_viewer: clientViewerRole,
};

export function isAgencyRole(role: AppRole): boolean {
  return role === 'agency_super_admin' || role === 'agency_analyst';
}

export function isClientRole(role: AppRole): boolean {
  return role === 'client_admin' || role === 'client_viewer';
}
