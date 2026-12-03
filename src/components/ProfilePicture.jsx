import FallbackImage from './FallbackImage';

// Platform avatars on the Gaming page, including optional animated Steam frames.
const ProfilePicture = ({ src, alt, animatedAvatar, frame, round = false }) => {
    const imageSources = [animatedAvatar?.animatedUrl, animatedAvatar?.staticUrl, src].filter(Boolean);
    const frameSources = [frame?.animatedUrl, frame?.staticUrl].filter(Boolean);

    return (
        <div className={`profile-picture${round ? ' profile-picture--round' : ''}`}>
            <div className={`profile-picture-stage${frameSources.length ? ' profile-picture-stage--framed' : ''}`}>
                <FallbackImage key={`image:${imageSources.join('|')}`} sources={imageSources} alt={alt} className="profile-picture-image" placeholderClass="profile-picture-placeholder" />
                <FallbackImage key={`frame:${frameSources.join('|')}`} sources={frameSources} alt="" className="profile-picture-frame" />
            </div>
        </div>
    );
};

export default ProfilePicture;
