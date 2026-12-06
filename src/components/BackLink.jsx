// "‹ Back to More" above a screen opened from More. Its line is 20 px; the tap
// reaches 12 px above and below it (and 8 px either side) over the page's own
// space, so it is a 44 px tap without moving anything.
export function BackLink({ to, onClick }) {
  return (
    <button onClick={onClick}
      className="relative z-10 text-sm font-bold text-sky-400 before:absolute before:-inset-x-2 before:-inset-y-3">
      ‹ Back to {to}
    </button>
  )
}
