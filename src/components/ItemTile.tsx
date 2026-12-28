import type { TarkovItem } from '../types/tarkov';

type ItemTileSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

interface ItemTileProps {
  item?: Pick<TarkovItem, 'name' | 'shortName' | 'iconLink' | 'baseImageLink' | 'backgroundColor' | 'width' | 'height'> | null;
  size?: ItemTileSize;
  showDimensions?: boolean;
  firBadge?: boolean;
  useBaseImage?: boolean;
  className?: string;
}

const RARITY_STYLES: Record<string, { bg: string; border: string }> = {
  violet: {
    bg: 'bg-gradient-to-br from-[#2d1b3d] to-[#170f21]',
    border: 'border-[#6b3fa0]/80',
  },
  yellow: {
    bg: 'bg-gradient-to-br from-[#332914] to-[#1a150a]',
    border: 'border-[#a38038]/80',
  },
  orange: {
    bg: 'bg-gradient-to-br from-[#3a2212] to-[#1d1109]',
    border: 'border-[#b86528]/75',
  },
  red: {
    bg: 'bg-gradient-to-br from-[#361519] to-[#1b0b0d]',
    border: 'border-[#8b2c35]/80',
  },
  blue: {
    bg: 'bg-gradient-to-br from-[#142336] to-[#0b131e]',
    border: 'border-[#2c5282]/80',
  },
  green: {
    bg: 'bg-gradient-to-br from-[#132a1d] to-[#0a160f]',
    border: 'border-[#2f6f44]/80',
  },
  grey: {
    bg: 'bg-gradient-to-br from-[#1f242d] to-[#12151a]',
    border: 'border-[#38404d]/80',
  },
  black: {
    bg: 'bg-gradient-to-br from-[#14161a] to-[#090a0d]',
    border: 'border-[#282d36]/90',
  },
  default: {
    bg: 'bg-gradient-to-br from-[#191d24] to-[#0d1015]',
    border: 'border-[#2a313d]/80',
  },
};

const SIZE_CLASSES: Record<ItemTileSize, string> = {
  xs: 'w-6 h-6 p-0.5 rounded-[3px]',
  sm: 'w-8 h-8 p-0.5 rounded',
  md: 'w-9 h-9 p-0.5 rounded',
  lg: 'w-12 h-12 p-1 rounded-md',
  xl: 'w-20 h-20 p-1.5 rounded-md',
};

export function ItemTile({
  item,
  size = 'md',
  showDimensions = false,
  firBadge = false,
  useBaseImage = false,
  className = '',
}: ItemTileProps) {
  const colorKey = (item?.backgroundColor ?? 'default').toLowerCase();
  const palette = RARITY_STYLES[colorKey] ?? RARITY_STYLES.default;
  const imgSrc = useBaseImage ? item?.baseImageLink || item?.iconLink : item?.iconLink || item?.baseImageLink;

  return (
    <div
      className={`relative shrink-0 border flex items-center justify-center overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] ${palette.bg} ${palette.border} ${SIZE_CLASSES[size]} ${className}`}
    >
      {imgSrc ? (
        <img
          src={imgSrc}
          alt={item?.shortName ?? ''}
          loading="lazy"
          className="w-full h-full object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]"
        />
      ) : (
        <span className="text-[9px] font-mono-num text-[#656e7d] font-bold">
          {item?.shortName?.slice(0, 2) ?? '??'}
        </span>
      )}

      {showDimensions && item && (
        <span className="absolute bottom-0.5 right-0.5 px-1 rounded-[2px] bg-black/70 text-[8px] font-mono-num font-bold leading-tight text-[#d4d0c5]">
          {item.width}×{item.height}
        </span>
      )}

      {firBadge && (
        <span
          title="Found in Raid required"
          className="absolute bottom-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-amber-400 text-[#0b0d10] flex items-center justify-center text-[8px] font-black leading-none shadow"
        >
          ✓
        </span>
      )}
    </div>
  );
}
