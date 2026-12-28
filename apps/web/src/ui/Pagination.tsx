import { useRef, type ReactNode } from 'react';
import { Button } from './Button';

function pageWindow(page: number, totalPages: number): number[] {
  const start = Math.max(1, Math.min(page - 2, totalPages - 4));
  const end = Math.min(totalPages, start + 4);
  return Array.from({ length: end - start + 1 }, (_, index) => start + index);
}

/** Previous, the page numbers or a `status` line in their place, and Next. */
export function Pagination({
  label,
  page,
  totalPages,
  onPage,
  status,
}: {
  label: string;
  page: number;
  totalPages: number;
  onPage: (page: number) => void;
  status?: ReactNode;
}) {
  const statusRef = useRef<HTMLParagraphElement>(null);

  function goTo(next: number) {
    onPage(next);
    // The button just used is disabled at either end and would drop focus.
    if (next === 1 || next === totalPages) statusRef.current?.focus();
  }

  return (
    <nav className="ui-pagination" aria-label={label}>
      <Button disabled={page <= 1} onClick={() => goTo(page - 1)}>
        Previous
      </Button>
      {status ? (
        <p ref={statusRef} role="status" tabIndex={-1}>
          {status}
        </p>
      ) : (
        pageWindow(page, totalPages).map((number) => (
          <Button
            key={number}
            aria-label={`Page ${number}`}
            aria-current={number === page ? 'page' : undefined}
            onClick={() => goTo(number)}
          >
            {number}
          </Button>
        ))
      )}
      <Button disabled={page >= totalPages} onClick={() => goTo(page + 1)}>
        Next
      </Button>
    </nav>
  );
}
