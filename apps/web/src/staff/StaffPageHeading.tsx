import { PageHeader } from '../ui/PageHeader';

export function StaffPageHeading({
  headingId,
  title,
  description,
  badge,
}: {
  headingId?: string;
  title: string;
  description: string;
  badge?: string;
}) {
  return (
    <PageHeader
      className="staff-inventory-page-heading"
      headingId={headingId}
      title={title}
      help={description}
      actions={
        badge && <span className="staff-page-heading-badge">{badge}</span>
      }
    />
  );
}
