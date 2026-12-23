/** ZAROAT brand colour. The logo keeps its own purple in both themes. */
export const BRAND_PURPLE = '#c96ce8'

/** The fox-head mark. */
export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="59 440 400 400" fill={BRAND_PURPLE} aria-hidden="true">
      <path fillRule="evenodd" d="M102 447 L259 621 L416 447 V688 L372 733 V567 L259 693 L147 567 V733 L102 684 Z" />
      <path fillRule="evenodd" d="M169 628 L259 722 L186 777 L169 758 Z M171 651 L182 640 L195 652 L183 665 Z" />
      <path fillRule="evenodd" d="M349 628 L259 722 L332 777 L349 758 Z M347 651 L336 640 L323 652 L335 665 Z" />
      <path d="M202 793 L259 731 L316 793 L282 833 L237 833 Z" />
    </svg>
  )
}

/** The ZAROAT wordmark, drawn as shapes so it looks the same on every device. */
export function LogoWordmark({ height = 14 }: { height?: number }) {
  return (
    <svg height={height} viewBox="483 611 732 94" fill={BRAND_PURPLE} aria-hidden="true" style={{ width: 'auto' }}>
      <path d="M483 611 H588 V628 L525 688 H588 V705 H483 V688 L546 628 H483 Z" />
      <path fillRule="evenodd" d="M603 705 L646 611 H685 L728 705 H701 L692 684 H639 L630 705 Z M649 664 H682 L665.5 630 Z" />
      <path fillRule="evenodd" d="M745 611 H815 Q850 611 850 640 Q850 667 830 675 L850 705 H821 L803 677 H770 V705 H745 Z M770 628 V662 H813 Q825 662 825 645 Q825 628 813 628 Z" />
      <path fillRule="evenodd" d="M866 658 Q866 611 922 611 Q978 611 978 658 Q978 705 922 705 Q866 705 866 658 Z M891 658 Q891 628 922 628 Q953 628 953 658 Q953 688 922 688 Q891 688 891 658 Z" />
      <path fillRule="evenodd" d="M985 705 L1028 611 H1067 L1110 705 H1083 L1074 684 H1021 L1012 705 Z M1031 664 H1064 L1047.5 630 Z" />
      <path d="M1108 611 H1215 V628 H1174 V705 H1149 V628 H1108 Z" />
    </svg>
  )
}
