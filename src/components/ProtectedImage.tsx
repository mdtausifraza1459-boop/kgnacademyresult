import React, { useEffect, useState } from 'react';
import { User } from 'lucide-react';
import { getAuthToken } from '../lib/api';

interface ProtectedImageProps {
  src: string;
  alt: string;
  hasImage: boolean;
  version?: number;
  className?: string;
  placeholderClassName?: string;
  placeholderLabel?: string;
  variant?: 'portrait' | 'signature';
  fallbackLogoSrc?: string;
}

/**
 * Loads authenticated media over fetch() using the Authorization: Bearer header
 * so tokens never leak into URL query parameters or browser history.
 */
export const ProtectedImage: React.FC<ProtectedImageProps> = ({
  src,
  alt,
  hasImage,
  version = 1,
  className = 'w-full h-full object-cover',
  placeholderClassName = 'w-full h-full flex flex-col items-center justify-center bg-slate-100 text-slate-400',
  placeholderLabel,
  variant = 'portrait',
  fallbackLogoSrc,
}) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let revoked = false;
    let currentUrl: string | null = null;

    if (!hasImage) {
      setBlobUrl(null);
      setFailed(false);
      return;
    }

    const token = getAuthToken();
    if (!token) {
      setBlobUrl(null);
      return;
    }

    setFailed(false);
    fetch(src, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    })
      .then((res) => {
        if (!res.ok) throw new Error('Image unavailable');
        return res.blob();
      })
      .then((blob) => {
        if (revoked) return;
        currentUrl = URL.createObjectURL(blob);
        setBlobUrl(currentUrl);
      })
      .catch(() => {
        if (!revoked) {
          setBlobUrl(null);
          setFailed(true);
        }
      });

    return () => {
      revoked = true;
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [src, hasImage, version]);

  if (!hasImage || failed || !blobUrl) {
    if (variant === 'signature') {
      return (
        <div className={placeholderClassName} aria-label={alt}>
          <span className="text-[11px] text-slate-400 italic">
            {placeholderLabel || 'Signature not uploaded'}
          </span>
        </div>
      );
    }
    if (fallbackLogoSrc) {
      return (
        <div
          className="w-full h-full flex flex-col items-center justify-center bg-white p-0.5"
          aria-label={alt}
        >
          <img
            src={fallbackLogoSrc}
            alt={alt}
            referrerPolicy="no-referrer"
            className="w-full h-full object-contain rounded-full select-none"
          />
        </div>
      );
    }
    return (
      <div className={placeholderClassName} aria-label={alt}>
        <User className="w-1/2 h-1/2 max-w-8 max-h-8 text-slate-400" strokeWidth={1.5} />
        {placeholderLabel && (
          <span className="text-[10px] font-medium text-slate-500 mt-1">{placeholderLabel}</span>
        )}
      </div>
    );
  }

  return (
    <img
      src={blobUrl}
      alt={alt}
      referrerPolicy="no-referrer"
      className={className}
      onError={() => setFailed(true)}
    />
  );
};
