import { useId, useState } from 'react';
import { Calendar, Clock } from 'lucide-react';
import FallbackImage from './FallbackImage';
import SegmentedTabs from './SegmentedTabs';

const tabs = [{ id: 'mostPlayed', label: 'Most played' }, { id: 'recents', label: 'Recents' }];

function duration(minutes) {
    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    if (!hours) return remainder + 'm';
    return hours + 'h' + (remainder ? ' ' + remainder + 'm' : '');
}

function playDate(date) {
    // Calendar dates were already localized by the collector.
    const [year, month, day] = date.split('-');
    return [month, day, year].join('/');
}

const GameList = ({ games, recent }) => (
    <ul className="stat-list steam-games">
        {games.slice(0, 5).map(game => (
            <li key={game.titleId}>
                <FallbackImage sources={[game.icon]} className="unlock-badge" placeholderClass="game-art-placeholder" />
                <div className="stat-text-stack">
                    <p className="game-name">{game.title}</p>
                    <p className="stat-meta">
                        {recent
                            ? <><Calendar size={14} aria-hidden="true" />Last Played: <time dateTime={game.lastPlayed}>{playDate(game.lastPlayed)}</time></>
                            : <><Clock size={14} aria-hidden="true" />{duration(game.playtimeMinutes)}</>}
                    </p>
                </div>
            </li>
        ))}
    </ul>
);

const NintendoActivity = ({ nintendo }) => {
    const id = useId();
    const [selected, setSelected] = useState('mostPlayed');
    const available = tabs.filter(tab => nintendo[tab.id]?.length);
    if (available.length === 1) {
        const tab = available[0];
        return <>
            <p className="stat-label">{tab.label}</p>
            <GameList games={nintendo[tab.id]} recent={tab.id === 'recents'} />
        </>;
    }
    return (
        <>
            <div className="stat-label">
                <SegmentedTabs id={id} label="Nintendo activity" tabs={tabs} selected={selected} onSelect={setSelected} />
            </div>
            {tabs.map(tab => (
                <div key={tab.id} id={id + '-' + tab.id} role="tabpanel"
                    aria-labelledby={id + '-tab-' + tab.id} hidden={selected !== tab.id}>
                    {selected === tab.id && <GameList games={nintendo[tab.id]} recent={tab.id === 'recents'} />}
                </div>
            ))}
        </>
    );
};

export default NintendoActivity;
