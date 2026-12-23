import { Component, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'

/** Keeps the shell usable if a page crashes, or if its code is gone because Kuro was updated while this tab was open. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="mx-auto max-w-md space-y-3 py-16 text-center">
        <h1 className="text-lg font-semibold">This page could not be shown</h1>
        <p className="text-sm text-muted-foreground">Kuro may have been updated since you opened this tab. Reloading usually fixes it.</p>
        <p className="font-mono text-xs break-words text-muted-foreground">{this.state.error.message}</p>
        <Button onClick={() => location.reload()}>Reload</Button>
      </div>
    )
  }
}
