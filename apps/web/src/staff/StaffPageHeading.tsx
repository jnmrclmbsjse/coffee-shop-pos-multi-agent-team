import { StaffPageTitle } from './StaffPageTitle';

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
    <header className="staff-inventory-page-heading">
      <div>
        <StaffPageTitle id={headingId}>{title}</StaffPageTitle>
        <p>{description}</p>
      </div>
      {badge && <span className="staff-page-heading-badge">{badge}</span>}
    </header>
  );
}
