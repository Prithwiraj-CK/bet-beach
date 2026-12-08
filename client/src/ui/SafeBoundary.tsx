import { Component } from 'react';
import type { ReactNode } from 'react';

/** Keeps one optional feature's failure from blanking the whole game. */
export class SafeBoundary extends Component<{ children: ReactNode; fallback?: ReactNode; onError?: (e: unknown) => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error('[trading] a trading panel failed and was closed:', error);
    this.props.onError?.(error);
  }
  render() {
    return this.state.failed ? this.props.fallback ?? null : this.props.children;
  }
}
