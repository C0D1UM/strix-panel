import * as settings from '@strix-panel/db/settings'
import { checkModelSettings } from '@strix-panel/shared/models'
import type { Settings, SettingsPatch } from '@strix-panel/shared/settings'
import { db } from '../../lib/db'
import { BadRequestError } from '../../lib/errors'

export const getSettings = (): Promise<Settings> => settings.getSettings(db)

// `userId` is null only for writes made by the server itself (tests).
export async function updateSettings(
  patch: SettingsPatch,
  userId: string | null,
): Promise<Settings> {
  if (patch.models) {
    // The model fields depend on each other, so the result is checked as a whole.
    const current = await getSettings()
    const error = checkModelSettings({ ...current.models, ...patch.models })
    if (error) throw new BadRequestError('INVALID_SETTINGS', error)
  }
  return settings.updateSettings(db, patch, userId)
}
