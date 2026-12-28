import { apiClient } from './core';

export interface UserNotification {
  id: string;
  severity: 'success' | 'info' | 'error';
  title: string;
  message: string;
  link: string | null;
  createdAt: string;
  readAt: string | null;
}

export const notificationService = {
  list: () => apiClient.get<{ items: UserNotification[]; unread: number }>('/notifications'),
  markAllRead: () => apiClient.post<null>('/notifications/read'),
};
