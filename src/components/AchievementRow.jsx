import FallbackImage from './FallbackImage';

// Static unlock row shared by Retro and Xbox. Callers choose the unit and badge.
const AchievementRow = ({ title, game, points, unit, date, badgeUrl, hardcore }) => (
    <li>
        <FallbackImage key={badgeUrl} sources={[badgeUrl]} alt={title} className="unlock-badge" placeholderClass="game-art-placeholder" />
        <div className="unlock-body stat-text-stack">
            <p className="unlock-title">{title}</p>
            <p className="unlock-game">{game}</p>
            <p className="stat-meta">
                {points != null && `${points} ${unit}`}
                {hardcore && <span className="hardcore-badge" title="hardcore">HC</span>}
                {date && <span className="unlock-date">{date}</span>}
            </p>
        </div>
    </li>
);
export default AchievementRow;
