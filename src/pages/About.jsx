import SocialIcons from '../components/SocialIcons';

const About = () => (
    <div className="page-container flex-center about-page">
        <div className="fade-in">
            <h1 className="section-title">about me</h1>

            <div className="glass-panel about-panel">
                <div className="about-body">
                    <p>
                        Hi! I&apos;m Kyle, a software engineer from Austin, Texas. I graduated from ACC with a bachelor&apos;s degree in Software Development and currently work as an engineer at Clozure and a DevOps intern at the University of Texas at Austin.
                    </p>

                    <p>
                        I&apos;m particularly interested in machine learning and data science. I enjoy both the experimentation that goes into developing a model and the engineering involved in building something useful around it.
                    </p>

                    <p>
                        I tend to gravitate toward difficult problems and projects where there&apos;s something new to figure out. Whether I&apos;m learning a new technology, working through an unfamiliar codebase, or building something from scratch, I care about understanding how things work rather than simply getting them to work once.
                    </p>
                </div>

                <div className="about-divider" aria-hidden="true"></div>

                <p className="about-outro">
                    I&apos;m always open to new connections, collaborations, projects and ideas, so please don&apos;t hesitate to reach out!
                </p>
            </div>

            <SocialIcons includeAll size={32} />
        </div>
    </div>
);

export default About;
