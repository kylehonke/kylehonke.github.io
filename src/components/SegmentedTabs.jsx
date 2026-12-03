// Controlled tab switcher used by the Xbox card. Both colors travel on one indicator.
const SegmentedTabs = ({ id, label, tabs, selected, onSelect }) => {
    const index = tabs.findIndex(tab => tab.id === selected);
    function navigate(event, position) {
        const count = tabs.length;
        const next = { ArrowRight: (position + 1) % count, ArrowLeft: (position + count - 1) % count, Home: 0, End: count - 1 }[event.key];
        if (next == null) return;
        event.preventDefault();
        onSelect(tabs[next].id);
        event.currentTarget.parentElement.querySelectorAll('button')[next].focus();
    }
    return (
        <div className="segmented-tabs" role="tablist" aria-label={label} style={{ '--tab-count': tabs.length, '--active-index': index }}>
            <span className="segmented-indicator" aria-hidden="true" />
            {tabs.map((tab, position) => (
                <button key={tab.id} type="button" role="tab" id={`${id}-tab-${tab.id}`} aria-controls={`${id}-${tab.id}`}
                    aria-selected={tab.id === selected} tabIndex={tab.id === selected ? 0 : -1}
                    onKeyDown={event => navigate(event, position)} onClick={() => onSelect(tab.id)}>{tab.label}</button>
            ))}
        </div>
    );
};

export default SegmentedTabs;
