/** Shown the moment a menu link is pressed, while the server gets the page ready. */
export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading" className="animate-pulse space-y-3">
      <div className="h-9 w-48 rounded-full bg-background" />
      <div className="h-28 rounded-card bg-background" />
      <div className="h-64 rounded-card bg-background" />
    </div>
  )
}
