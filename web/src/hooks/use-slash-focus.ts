import { useEffect, useRef } from 'react'

/** Ref for a search box that takes focus when "/" is pressed outside a text field. */
export function useSlashFocus() {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable], [role=dialog], [role=alertdialog]')) return
      e.preventDefault(); ref.current?.focus()
    }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  }, [])
  return ref
}
