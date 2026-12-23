/** App UI (brief 23 Dec 2026): a work page: the title over a frosted white sheet on the pale page. */
/** `overlay` (the app panel) renders outside the sheet: its backdrop-filter would trap a fixed drawer. */
export function PageSheet({ title, children, aside, overlay }: { title: string; children: React.ReactNode; aside?: React.ReactNode; overlay?: React.ReactNode }) {
  return (
    <div className="w view">
      <div className="sheet">
        <div className="ph">
          <div>
            <h1>{title}</h1>
          </div>
          {aside}
        </div>
        {children}
      </div>
      {overlay}
    </div>
  );
}
