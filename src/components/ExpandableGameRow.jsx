import { useEffect, useId, useRef } from 'react';
import FallbackImage from './FallbackImage';

const HOVER_DELAY_MS = 40;

// Xbox's compact game row and inline case. The parent owns the single open title.
const ExpandableGameRow = ({ game, hours, date, expanded, onOpen, onClose }) => {
    const timer = useRef();
    const pointer = useRef(null);
    const detailId = useId();
    useEffect(() => () => clearTimeout(timer.current), []);
    const { title, imageUrl, coverUrl, unlocked, total } = game;
    const hasCounts = Number.isFinite(unlocked) && total > 0 && unlocked <= total;
    const ratio = hasCounts ? `${unlocked}/${total}` : null;
    function cancelPreview() {
        clearTimeout(timer.current);
        timer.current = null;
    }
    // Listen for motion so resizing a row beneath a stationary cursor cannot select its neighbor.
    function preview(event) {
        if (expanded || timer.current || event.pointerType === 'touch' || event.buttons) return;
        timer.current = setTimeout(() => {
            timer.current = null;
            onOpen();
        }, HOVER_DELAY_MS);
    }
    return (
        <li className={`expandable-game${expanded ? ' is-open' : ''}`} onPointerMove={preview} onPointerLeave={cancelPreview}>
            <button className="game-trigger" type="button" aria-label={`${title} game details`} aria-controls={detailId} aria-expanded={expanded}
                onPointerDown={event => { pointer.current = event.pointerType; cancelPreview(); }}
                onFocus={() => { if (!pointer.current) onOpen(); }} onBlur={() => { pointer.current = null; onClose(); }}
                onClick={() => { cancelPreview(); if (expanded) onClose(); else onOpen(); }}
                onKeyDown={event => { if (event.key === 'Escape') onClose(); }} />
            <div className="game-compact" aria-hidden={expanded}>
                <FallbackImage sources={[imageUrl, coverUrl]} className="game-tile" placeholderClass="game-art-placeholder" />
                <div className="game-copy">
                    <strong>{title}</strong>
                    {(hours || ratio) && <small>{[hours, ratio && `${ratio} unlocked`].filter(Boolean).join(' · ')}</small>}
                    {date && <small>Last played {date}</small>}
                </div>
            </div>
            <div className="game-fold" id={detailId} aria-hidden={!expanded}>
                <div className="game-clip"><div className="game-case">
                    <FallbackImage sources={[coverUrl, imageUrl]} className="game-cover" placeholderClass="game-art-placeholder" />
                    <div className="game-copy">
                        <strong>{title}</strong>
                        {hours && <b className="case-hours">{hours}</b>}
                        {ratio && <><small>{ratio} achievements</small><progress value={unlocked} max={total} aria-label="Achievements unlocked" /></>}
                    </div>
                    {date && <div className="case-date"><span>Last played</span><time dateTime={game.lastPlayed}>{date}</time></div>}
                </div></div>
            </div>
        </li>
    );
};
export default ExpandableGameRow;
