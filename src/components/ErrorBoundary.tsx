import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let message = error.message || 'An unexpected interface error occurred.';
    try {
      const parsed = JSON.parse(message) as { error?: string; operationType?: string; path?: string };
      if (parsed.error && parsed.operationType) {
        message = `Database ${parsed.operationType} failed on ${parsed.path || 'workspace'}: ${parsed.error}`;
      }
    } catch {
      // Plain error message
    }
    return { hasError: true, message };
  }

  componentDidCatch(error: Error) {
    console.error('NEXOPS ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F7F1E8] p-6 text-[#29252A]">
          <div className="w-full max-w-md rounded-2xl border border-[#D9C5AA] bg-[#FCFAF6] p-7 text-center">
            <AlertTriangle className="mx-auto h-9 w-9 text-[#641F35]" />
            <h1 className="mt-4 font-display text-xl font-bold">Something interrupted NEXOPS</h1>
            <p className="mt-2 text-sm text-[#5C545D]">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#641F35] px-4 py-2 text-sm font-medium text-[#F7F1E8] hover:bg-[#4C1627]"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Reload workspace</span>
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
