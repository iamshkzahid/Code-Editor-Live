/**
 * NotificationManager — Accessible, non-blocking toast notifications with deduplication,
 * keyboard accessibility, reduced-motion compliance, and auto-dismissal.
 */
import { productPolicy } from '../product/productPolicy';
import type { IDisposable } from '../core/IDisposable';

export type NotificationType = 'info' | 'success' | 'warning' | 'error';

export interface NotificationOptions {
  title: string;
  message?: string;
  type?: NotificationType;
  durationMs?: number;
  id?: string;
}

export interface NotificationItem extends NotificationOptions {
  id: string;
  createdAt: number;
}

export class NotificationManager implements IDisposable {
  private container: HTMLElement;
  private notifications: NotificationItem[] = [];
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private disposed = false;
  private lastMessageTimestamp = new Map<string, number>();

  constructor(container: HTMLElement) {
    this.container = container;
    this.container.id = 'notifications';
    this.container.setAttribute('role', 'region');
    this.container.setAttribute('aria-label', 'Notifications');
    this.container.setAttribute('aria-live', 'polite');
    // No aria-atomic: announce only newly added toasts, not the whole list.
  }

  show(options: NotificationOptions): string {
    if (this.disposed) return '';

    // Deduplicate rapid identical notifications within 1,000ms
    const sig = `${options.type ?? 'info'}:${options.title}:${options.message ?? ''}`;
    const now = Date.now();
    const lastTime = this.lastMessageTimestamp.get(sig) ?? 0;
    if (now - lastTime < 1_000) {
      return ''; // suppressed duplicate
    }
    this.lastMessageTimestamp.set(sig, now);

    const id = options.id ?? `notif-${now}-${Math.random().toString(36).slice(2, 7)}`;
    const type = options.type ?? 'info';
    const durationMs = options.durationMs ?? productPolicy.toast.dismissMs;

    // Remove existing with same id if any
    this.dismiss(id);

    const item: NotificationItem = {
      ...options,
      id,
      type,
      durationMs,
      createdAt: now,
    };

    this.notifications.unshift(item);

    // Enforce maxVisible limit from productPolicy
    const maxVisible = productPolicy.toast.maxVisible;
    if (this.notifications.length > maxVisible) {
      const removed = this.notifications.slice(maxVisible);
      for (const r of removed) {
        this.clearTimer(r.id);
      }
      this.notifications = this.notifications.slice(0, maxVisible);
    }

    this.render();

    if (durationMs > 0) {
      const timer = setTimeout(() => {
        this.dismiss(id);
      }, durationMs);
      this.timers.set(id, timer);
    }

    return id;
  }

  dismiss(id: string): void {
    if (this.disposed) return;
    this.clearTimer(id);
    const index = this.notifications.findIndex((n) => n.id === id);
    if (index !== -1) {
      this.notifications.splice(index, 1);
      this.render();
    }
  }

  private clearTimer(id: string): void {
    const timer = this.timers.get(id);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(id);
    }
  }

  private render(): void {
    if (this.disposed) return;
    if (this.notifications.length === 0) {
      this.container.replaceChildren();
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const item of this.notifications) {
      const el = document.createElement('div');
      el.className = `notification notification-${item.type}`;
      el.setAttribute('role', 'status');
      el.tabIndex = 0; // keyboard focusable for accessibility

      const contentEl = document.createElement('div');
      contentEl.className = 'notification-body';
      contentEl.style.flex = '1';

      const titleEl = document.createElement('div');
      titleEl.className = 'notification-title';
      titleEl.style.fontWeight = '600';
      titleEl.style.fontSize = '12px';
      titleEl.style.color = 'var(--text-primary)';
      titleEl.textContent = item.title;
      contentEl.appendChild(titleEl);

      if (item.message) {
        const msgEl = document.createElement('div');
        msgEl.className = 'notification-message';
        msgEl.style.fontSize = '11px';
        msgEl.style.color = 'var(--text-secondary)';
        msgEl.style.marginTop = '2px';
        msgEl.textContent = item.message;
        contentEl.appendChild(msgEl);
      }

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'notification-close';
      closeBtn.setAttribute('aria-label', 'Dismiss notification');
      closeBtn.style.background = 'transparent';
      closeBtn.style.border = 'none';
      closeBtn.style.color = 'var(--text-secondary)';
      closeBtn.style.cursor = 'pointer';
      closeBtn.style.padding = '2px 4px';
      closeBtn.style.fontSize = '14px';
      closeBtn.textContent = '×';
      closeBtn.onclick = () => this.dismiss(item.id);

      el.append(contentEl, closeBtn);
      fragment.appendChild(el);
    }

    this.container.replaceChildren(fragment);
  }

  dispose(): void {
    this.disposed = true;
    for (const [id] of this.timers) {
      this.clearTimer(id);
    }
    this.notifications = [];
    this.container.replaceChildren();
  }
}
