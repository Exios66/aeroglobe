import type { PropsWithChildren, ReactNode } from 'react';
import { Component } from 'react';

type ErrorBoundaryProps = PropsWithChildren<{
  fallback: ReactNode;
  /** A new value tries the children again after an error. */
  resetKey?: unknown;
}>;

type ErrorBoundaryState = {
  hasError: boolean;
};

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
  };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    console.error(error);
  }

  componentDidUpdate({ resetKey }: ErrorBoundaryProps) {
    if (this.state.hasError && resetKey !== this.props.resetKey) this.setState({ hasError: false });
  }

  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}
