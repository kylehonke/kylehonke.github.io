import { useEffect, useId, useRef, useState } from 'react';
import AchievementRow from './AchievementRow';
import ExpandableGameRow from './ExpandableGameRow';
import SegmentedTabs from './SegmentedTabs';

const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
function dateLabel(value) {
    return value && Number.isFinite(Date.parse(value)) ? dateFormat.format(new Date(value)) : null;
}
function timeLabel(minutes) {
    if (!Number.isFinite(minutes)) return null;
    if (minutes > 0 && minutes < 60) return '<1h';
    return `${Math.round(minutes / 60)}h`;
}

// Activity beneath the Xbox profile. Old snapshots keep their recent-games label.
const XboxActivity = ({ xbox }) => {
    const id = useId();
    const list = useRef(null);
    const ranked = xbox?.mostPlayed;
    const unlocks = xbox?.recentUnlocks;
    const legacy = !Array.isArray(ranked) && Boolean(xbox?.recentGames?.length);
    const games = legacy ? xbox.recentGames : ranked;
    const [selected, setSelected] = useState(() => !games?.length && unlocks?.length ? 'unlocks' : 'games');
    const [active, setActive] = useState(null);
    useEffect(() => {
        if (active === null) return;
        const dismiss = event => { if (!list.current?.contains(event.target)) setActive(null); };
        document.addEventListener('pointerdown', dismiss);
        return () => document.removeEventListener('pointerdown', dismiss);
    }, [active]);
    const tabs = [{ id: 'games', label: legacy ? 'Recent games' : 'Most played' }, { id: 'unlocks', label: 'Recent unlocks' }];
    function select(tab) {
        setActive(null);
        setSelected(tab);
    }
    return (
        <div className="xbox-activity">
            <SegmentedTabs id={id} label="Xbox activity" tabs={tabs} selected={selected} onSelect={select} />
            <div id={`${id}-games`} role="tabpanel" aria-labelledby={`${id}-tab-games`} hidden={selected !== 'games'}>
                {selected === 'games' && (games?.length ? <>
                    {!legacy && <p className="xbox-scope">Xbox One games with reported playtime</p>}
                    <ul ref={list} className="expanded-game-list" onPointerLeave={event => {
                        if (event.pointerType !== 'touch') setActive(null);
                    }}>
                        {games.slice(0, 5).map(entry => {
                            const game = typeof entry === 'string' ? { title: entry } : entry;
                            const key = game.titleId ?? game.title;
                            return <ExpandableGameRow key={key} game={game} date={dateLabel(game.lastPlayed)}
                                hours={legacy ? game.playtimeHours ?? timeLabel(game.playtimeMinutes) : timeLabel(game.playtimeMinutes)}
                                expanded={active === key} onOpen={() => setActive(key)}
                                onClose={() => setActive(current => current === key ? null : current)} />;
                        })}
                    </ul>
                </> : <p className="stat-empty">{Array.isArray(ranked) ? 'no recorded playtime' : 'playtime currently unavailable'}</p>)}
            </div>
            <div id={`${id}-unlocks`} role="tabpanel" aria-labelledby={`${id}-tab-unlocks`} hidden={selected !== 'unlocks'}>
                {unlocks?.length ? <><p className="xbox-scope">Xbox One achievements</p><ul className="stat-list xbox-unlocks">
                    {unlocks.slice(0, 5).map(item => <AchievementRow key={item.key} {...item} date={dateLabel(item.unlockedAt)} unit="G" />)}
                </ul></> : <p className="stat-empty">{Array.isArray(unlocks) ? 'no dated unlocks' : 'recent unlocks currently unavailable'}</p>}
            </div>
        </div>
    );
};
export default XboxActivity;
