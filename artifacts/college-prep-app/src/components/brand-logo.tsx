const logoPath = `${import.meta.env.BASE_URL}scholarships-prep-my-apps-logo`;

export function BrandLogo({ className, onDark = false }: { className: string; onDark?: boolean }) {
  return (
    <img
      className={className}
      src={`${logoPath}${onDark ? "-on-dark" : ""}.png`}
      alt="Scholarships - Prep My Apps"
      data-testid="img-scholarships-prep-my-apps-logo"
    />
  );
}
