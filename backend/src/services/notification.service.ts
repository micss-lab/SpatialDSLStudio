import prisma from '../config/database';

export interface NotificationInput {
  severity: 'success' | 'info' | 'error';
  title: string;
  message: string;
  /** A path in Studio to open. */
  link?: string;
}

const SHOWN = 20;

/** Messages for one user, shown in Studio. */
export class NotificationService {
  async send(userId: string, input: NotificationInput): Promise<void> {
    await prisma.notification.create({ data: { userId, ...input } });
  }

  async list(userId: string) {
    const [items, unread] = await Promise.all([
      prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: SHOWN,
        select: { id: true, severity: true, title: true, message: true, link: true, createdAt: true, readAt: true },
      }),
      prisma.notification.count({ where: { userId, readAt: null } }),
    ]);
    return { items, unread };
  }

  async markAllRead(userId: string, now: Date = new Date()): Promise<void> {
    await prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: now } });
  }
}

export const notificationService = new NotificationService();
