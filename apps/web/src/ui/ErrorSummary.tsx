import { Notice } from './Notice';

/** The refused fields of a long window. Each line goes to its field. */
export function ErrorSummary({
  title,
  items,
}: {
  title: string;
  items: readonly { id: string; message: string }[];
}) {
  if (items.length === 0) return null;
  return (
    <Notice tone="danger" title={title}>
      <ul>
        {items.map(({ id, message }) => (
          <li key={`${id} ${message}`}>
            <a
              href={`#${id}`}
              onClick={(event) => {
                event.preventDefault();
                document.getElementById(id)?.focus();
              }}
            >
              {message}
            </a>
          </li>
        ))}
      </ul>
    </Notice>
  );
}
