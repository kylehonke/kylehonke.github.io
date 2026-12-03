import { useState } from 'react';

// Used by profile pictures, game covers and unlock badges. Tries each source once.
const FallbackImage = ({ sources, alt = '', className, placeholderClass = '' }) => {
    const [failed, setFailed] = useState([]);
    const src = sources.find(url => url && !failed.includes(url));
    if (!src) {
        return placeholderClass
            ? <span className={`${className} ${placeholderClass}`} role={alt ? 'img' : undefined} aria-label={alt ? `${alt} unavailable` : undefined} />
            : null;
    }
    return <img src={src} alt={alt} className={className} decoding="async" onError={() => setFailed(previous => [...previous, src])} />;
};

export default FallbackImage;
