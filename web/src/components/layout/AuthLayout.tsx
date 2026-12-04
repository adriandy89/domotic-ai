import { Outlet } from 'react-router-dom';
import { ThemeToggle } from '../ui/theme-toggle';

export default function AuthLayout() {
  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-background relative overflow-hidden transition-colors duration-300">
      <div className="absolute top-4 right-4 z-50">
        <ThemeToggle showStylesLink={false} />
      </div>
      {/* Background Effects */}
      <div className="absolute inset-0 w-full h-full bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-secondary via-background to-background z-0" />

      {/* Animated Orbs */}
      <div className="absolute top-0 -left-4 w-72 h-72 bg-brand-to rounded-full filter blur-3xl opacity-20 animate-blob" />
      <div className="absolute top-0 -right-4 w-72 h-72 bg-brand-from rounded-full filter blur-3xl opacity-20 animate-blob animation-delay-2000" />
      <div className="absolute -bottom-8 left-20 w-72 h-72 bg-primary rounded-full filter blur-3xl opacity-20 animate-blob animation-delay-4000" />

      {/* Style pattern (dot grid, mesh…), self-hosted: no external assets. */}
      <div
        className="absolute inset-0 opacity-60 z-[1]"
        style={{
          backgroundImage: 'var(--app-bg-image)',
          backgroundSize: 'var(--app-bg-size)',
        }}
      />

      {/* Content */}
      <div className="relative z-10 w-full max-w-md px-4">
        <Outlet />
      </div>
    </div>
  );
}
