export interface ToastItem {
  id: number;
  message: string;
  action?: { label: string; run: () => void };
  kind: 'info' | 'error';
}

class Toasts {
  items = $state<ToastItem[]>([]);
  private next = 1;

  show(message: string, opts: { action?: ToastItem['action']; kind?: ToastItem['kind']; timeout?: number } = {}): void {
    const id = this.next++;
    const item: ToastItem = { id, message, kind: opts.kind ?? 'info' };
    if (opts.action) item.action = opts.action;
    this.items = [...this.items, item];
    setTimeout(() => this.dismiss(id), opts.timeout ?? (opts.action ? 8000 : 4000));
  }

  error(message: string): void {
    this.show(message, { kind: 'error', timeout: 7000 });
  }

  dismiss(id: number): void {
    this.items = this.items.filter((t) => t.id !== id);
  }
}

export const toasts = new Toasts();
