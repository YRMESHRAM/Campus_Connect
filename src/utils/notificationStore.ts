// notificationStore.ts
// Unified notification store combining base campus notifications and live
// teacher-posted announcements/activities, with persistent seen/read state.

import baseNotifications from '../data/notifications.json';
import {
  getAnnouncements,
  subscribeAnnouncements,
  TYPE_LABEL,
  type AnnouncementType,
} from './announcementStore';

export type NotificationCategory =
  | 'announcement'
  | 'faculty'
  | 'emergency'
  | 'event'
  | 'info';

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  time: string;
  timestamp: number;
  isRead: boolean;
  type: NotificationCategory;
  author?: string;
  isFacultyActivity?: boolean;
}

const READ_STORAGE_KEY = 'campus_read_notifications';
const NOTIFICATIONS_EVENT = 'campus-notifications-updated';

function getReadIds(): Set<string> {
  try {
    const raw = localStorage.getItem(READ_STORAGE_KEY);
    if (!raw) return new Set<string>();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set<string>();
  } catch {
    return new Set<string>();
  }
}

function saveReadIds(ids: Set<string>): void {
  try {
    localStorage.setItem(READ_STORAGE_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // ignore storage quota errors
  }
}

function emitNotificationsChanged(): void {
  window.dispatchEvent(new CustomEvent(NOTIFICATIONS_EVENT));
}

function mapAnnouncementType(type: AnnouncementType): NotificationCategory {
  if (type === 'event') return 'event';
  if (type === 'alert') return 'emergency';
  return 'announcement';
}

function formatActivityTitle(author: string, type: AnnouncementType): string {
  const label = TYPE_LABEL[type] || 'Activity';
  return `${author} · ${label}`;
}

export function getNotifications(): AppNotification[] {
  const readIds = getReadIds();

  const activityNotifications: AppNotification[] = getAnnouncements().map((ann) => ({
    id: ann.id,
    title: formatActivityTitle(ann.author, ann.type),
    message: ann.text,
    time: ann.time,
    timestamp: ann.timestamp,
    isRead: readIds.has(ann.id),
    type: mapAnnouncementType(ann.type),
    author: ann.author,
    isFacultyActivity: true,
  }));

  const staticNotifications: AppNotification[] = (baseNotifications as any[]).map((n, index) => {
    const id = String(n.id);
    const baseRead = typeof n.isRead === 'boolean' ? n.isRead : false;
    return {
      id,
      title: n.title,
      message: n.message,
      time: n.time || 'Just now',
      timestamp: index,
      isRead: baseRead || readIds.has(id),
      type: (n.type as NotificationCategory) || 'info',
      isFacultyActivity: false,
    };
  });

  // Newest faculty-posted activities appear first, followed by base notifications
  return [...activityNotifications, ...staticNotifications];
}

export function getUnreadNotificationCount(): number {
  return getNotifications().filter((n) => !n.isRead).length;
}

export function markNotificationRead(id: string): void {
  const readIds = getReadIds();
  if (!readIds.has(id)) {
    readIds.add(id);
    saveReadIds(readIds);
    emitNotificationsChanged();
  }
}

export function markAllNotificationsRead(): void {
  const all = getNotifications();
  const readIds = getReadIds();
  let changed = false;
  for (const item of all) {
    if (!readIds.has(item.id)) {
      readIds.add(item.id);
      changed = true;
    }
  }
  if (changed) {
    saveReadIds(readIds);
    emitNotificationsChanged();
  }
}

export function subscribeNotifications(
  callback: (items: AppNotification[]) => void
): () => void {
  const refresh = () => callback(getNotifications());

  const storageHandler = (e: StorageEvent) => {
    if (e.key === READ_STORAGE_KEY || e.key === null) {
      refresh();
    }
  };

  window.addEventListener(NOTIFICATIONS_EVENT, refresh);
  window.addEventListener('storage', storageHandler);
  const unsubscribeAnn = subscribeAnnouncements(refresh);

  return () => {
    window.removeEventListener(NOTIFICATIONS_EVENT, refresh);
    window.removeEventListener('storage', storageHandler);
    unsubscribeAnn();
  };
}
