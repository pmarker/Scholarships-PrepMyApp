const logoPath = `${import.meta.env.BASE_URL}scholarships-prep-my-apps-logo.jpg`;

export function BrandLogo({ className }: { className: string }) {
  return (
    <img
      className={className}
      src={logoPath}
      alt="Scholarships - Prep My Apps"
      data-testid="img-scholarships-prep-my-apps-logo"
    />
  );
}
