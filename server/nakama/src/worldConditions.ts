import { DEFAULT_WORLD_CONDITIONS, parseWorldConditions } from '@afterlife/shared';
import type { WorldConditions, WorldConditionsState } from '@afterlife/shared';

const key = { collection: 'world_settings', key: 'conditions', userId: '00000000-0000-0000-0000-000000000000' };

export function managesWorld(ctx: nkruntime.Context, userId = ctx.userId): boolean {
  return Boolean(userId && ctx.env?.AFTERLIFE_ADMIN_USER_ID === userId);
}

export function readWorldConditions(nk: nkruntime.Nakama): WorldConditionsState {
  const value = nk.storageRead([key])[0]?.value;
  const settings = parseWorldConditions(value);
  return settings && Number.isSafeInteger(value.revision) && value.revision > 0
    ? { ...settings, revision: value.revision } : DEFAULT_WORLD_CONDITIONS;
}

export function writeWorldConditions(nk: nkruntime.Nakama, settings: WorldConditions): WorldConditionsState {
  const previous = nk.storageRead([key])[0];
  const revision = previous?.value?.revision ?? 0;
  if (previous?.value?.time === settings.time && previous.value.weather === settings.weather) return { ...settings, revision };
  const value = { ...settings, revision: revision + 1 };
  nk.storageWrite([{ ...key, value, version: previous?.version ?? '*', permissionRead: 0, permissionWrite: 0 }]);
  return value;
}
