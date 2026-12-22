import React from 'react';
import { Link } from 'react-router-dom';
import { FiChevronRight } from 'react-icons/fi';

const BANNER_URL =
  'https://res.cloudinary.com/danmkw7ni/image/upload/f_auto,q_auto/v1787325326/main_banner_full_mj06em.png';

// HOLIDAY BANNER (temporary): set to false after the holidays to bring back
// the regular banner image above. Nothing of the regular banner was removed.
const SHOW_HOLIDAY_BANNER = true;
const HOLIDAY_VIDEO_URL = '/holiday/christmas_tree.mp4';
const HOLIDAY_CREDIT = {
  name: 'Akkshansh Bagga',
  url: 'https://www.linkedin.com/in/akkshansh/',
  detail: 'a senior from Williams College',
};

const HERO_FONT: React.CSSProperties = {
  fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif",
};

const FAQ_LINKS = [
  { keyword: 'packed particle scaffold', keywordColor: 'text-link-100' },
  { keyword: '3D pore', keywordColor: 'text-link-100' },
];

const HeroSection: React.FC = () => {
  const scrollToTerminology = () => {
    const heading = document.getElementById('terminology-heading');
    if (!heading) return;

    const start = window.scrollY;
    const offset = 120;
    const duration = 1200;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const eased = progress < 0.5
        ? 2 * progress * progress
        : 1 - Math.pow(-2 * progress + 2, 2) / 2;
      // Recalculate target each frame so layout shifts from loading images
      // don't cause the scroll to land short
      const end = heading.getBoundingClientRect().top + window.scrollY - offset;
      window.scrollTo(0, start + (end - start) * eased);
      if (progress < 1) requestAnimationFrame(step);
    };

    requestAnimationFrame(step);
  };

  return (
    <section className={`w-full bg-white ${SHOW_HOLIDAY_BANNER ? 'pb-4 md:pb-20' : 'pb-20'}`}>
      {/* Desktop: side-by-side | Mobile: banner behind, text overlay */}
      <div className={`relative ${SHOW_HOLIDAY_BANNER ? 'md:min-h-[95vh]' : 'min-h-[95vh]'}`}>
        {SHOW_HOLIDAY_BANNER ? (
          <>
            {/* Holiday banner — tree video on the left, credit beneath it.
                Mobile: stacked above the text card instead of behind it. */}
            <div className="relative md:absolute md:inset-0 md:right-[50%] flex flex-col items-center justify-center p-6">
              <video
                src={HOLIDAY_VIDEO_URL}
                autoPlay
                loop
                muted
                playsInline
                aria-label="Christmas tree drawn from LOVAMAP path data on an inverted-cone particle domain"
                className="max-h-[55vh] md:max-h-[80vh] w-auto max-w-full object-contain mix-blend-multiply"
              />
              <p className="mt-4 text-sm text-gray-500 text-center" style={HERO_FONT}>
                Credit to{' '}
                <a
                  href={HOLIDAY_CREDIT.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-link-100 font-semibold hover:underline"
                >
                  {HOLIDAY_CREDIT.name}
                </a>
                , {HOLIDAY_CREDIT.detail}.
                <br />
                Created by running LOVAMAP on an
                inverted-cone particle domain and plotting path data.
              </p>
              <p className="mt-3 text-base text-gray-600 italic text-center" style={HERO_FONT}>
                Happy Holidays! May your stockings have a low void volume fraction.
              </p>
            </div>
          </>
        ) : (
          /* Banner image — full width background */
          <img
            src={BANNER_URL}
            alt="LOVAMAP banner"
            loading="eager"
            className="absolute inset-0 w-full h-full object-cover object-left"
          />
        )}

        {/* Text content — floating card over the banner */}
        <div
          className={`relative z-10 flex items-center justify-end ${SHOW_HOLIDAY_BANNER ? 'md:min-h-[95vh]' : 'min-h-[95vh]'} px-4 md:px-10 pointer-events-none`}
        >
          <div
            className={`w-full md:w-[45%] flex flex-col justify-center px-8 md:px-12 lg:px-16 ${SHOW_HOLIDAY_BANNER ? 'pt-10 pb-8 md:py-16' : 'py-16'} bg-white/75 backdrop-blur-sm rounded-2xl pointer-events-auto`}
            style={HERO_FONT}
          >
          <h1 className="text-3xl md:text-4xl lg:text-5xl font-bold leading-tight text-black mb-8">
            LOVAMAP is a software that analyzes packed particle porosity
          </h1>
          <p className="text-xl md:text-2xl lg:text-[1.7rem] text-black mb-10 leading-relaxed" style={{ fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif", fontWeight: 300 }}>
            It starts by breaking up the void space between particles into
            natural open pockets of space called &lsquo;3D pores&rsquo;
          </p>

          <div className="mb-10">
            <Link
              to="/run"
              className="button-secondary px-12 py-4 text-lg md:text-xl"
            >
              Run LOVAMAP
            </Link>
          </div>

          {/* FAQ links that scroll to terminology section */}
          <div className="space-y-1.5 max-w-md">
            <p className="text-lg md:text-xl text-gray-500">FAQ:</p>
            {FAQ_LINKS.map((item, idx) => (
              <button
                key={idx}
                onClick={scrollToTerminology}
                className="flex items-center gap-2 text-lg md:text-xl text-gray-500 hover:text-gray-700 transition-colors text-left"
              >
                <FiChevronRight className="w-5 h-5 flex-shrink-0" />
                <span>
                  What&rsquo;s a{' '}
                  <span className={`font-semibold ${item.keywordColor}`}>
                    {item.keyword}
                  </span>
                  ?
                </span>
              </button>
            ))}
          </div>

          <p className="mt-8 text-sm text-gray-500">
            Offered by the Materials in Medicine Center at Duke University
          </p>
          </div>
        </div>
      </div>
    </section>
  );
};

export default HeroSection;
