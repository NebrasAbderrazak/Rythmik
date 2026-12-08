// The beat you had before opening a shared link, kept until you take it back or discard it.
import { parsePattern, serializePattern } from '../audio/pattern.js';
import { getDefaultStorage } from './persistence.js';

export const BACKUP_KEY = 'rythmik:pattern:before-link';

/** Keeps the first beat that was put aside: a second link must not replace it. */
export function saveBackup(pattern, storage = getDefaultStorage()) {
  if (!storage) return false;
  try {
    if (storage.getItem(BACKUP_KEY)) return true;
    storage.setItem(BACKUP_KEY, serializePattern(pattern));
    return true;
  } catch {
    return false;
  }
}

/** The beat put aside by a shared link, or null. Never throws. */
export function loadBackup(storage = getDefaultStorage()) {
  if (!storage) return null;
  try {
    const text = storage.getItem(BACKUP_KEY);
    return typeof text === 'string' && text.trim() ? parsePattern(text) : null;
  } catch {
    return null;
  }
}

export function clearBackup(storage = getDefaultStorage()) {
  try {
    storage?.removeItem(BACKUP_KEY);
  } catch {
    // nothing to clear
  }
}
