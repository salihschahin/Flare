export function FlareLogo({ size = 'sm', pulse = false }: { size?: 'sm' | 'lg'; pulse?: boolean }) {
  const boxCls =
    size === 'lg'
      ? 'w-16 h-16 rounded-2xl border-[#e5a95c]/45 shadow-[0_0_32px_rgba(229,169,92,0.22)]'
      : 'w-7 h-7 rounded-lg border-[#e5a95c]/40 shadow-[0_0_12px_rgba(229,169,92,0.18)]';
  const svgCls = size === 'lg' ? 'w-10 h-10' : 'w-4.5 h-4.5';

  return (
    <div
      className={`relative bg-gradient-to-b from-[#171d29] to-[#0b0e14] border flex items-center justify-center shrink-0 ${boxCls}`}
    >
      <svg viewBox="0 0 24 24" className={`${svgCls} ${pulse ? 'animate-pulse' : ''}`} fill="none">
        <defs>
          <radialGradient id="flare-core" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fff4d9" />
            <stop offset="48%" stopColor="#f59e42" />
            <stop offset="100%" stopColor="#e5a95c" />
          </radialGradient>
        </defs>
        <circle cx="12" cy="12" r="6.8" stroke="#e5a95c" strokeOpacity="0.5" strokeWidth="1.2" />
        <path
          d="M12 2.4L13.7 10.3L21.6 12L13.7 13.7L12 21.6L10.3 13.7L2.4 12L10.3 10.3L12 2.4Z"
          fill="url(#flare-core)"
        />
        <path
          d="M7.3 7.3L10.8 10.8M16.7 7.3L13.2 10.8M16.7 16.7L13.2 13.2M7.3 16.7L10.8 13.2"
          stroke="#f0be7a"
          strokeOpacity="0.7"
          strokeWidth="1.15"
          strokeLinecap="round"
        />
        <circle cx="12" cy="12" r="1.8" fill="#fff7e6" />
      </svg>
    </div>
  );
}
