import React from 'react';
import { FaEnvelope } from 'react-icons/fa';
import { ToolVersions } from '../../app/models/job';
import { isMonolayerAvailable } from '../../app/helpers/monolayer';
import { isBiomatchaAvailable } from '../../app/helpers/segmentationMethods';
import RunItYourself from './run-it-yourself';

interface RunLandingHeroProps {
	isLoggedIn: boolean;
	onCtaClick: () => void;
	toolVersions?: ToolVersions | null;
}

interface Step { title: string; text: string; isOptional?: boolean; isBeta?: boolean }

/** Without versions (still loading, or core cannot be reached), everything is listed. */
const getSteps = (versions: ToolVersions | null | undefined): Step[] => [
	...(!versions || isMonolayerAvailable(versions) ? [{
		title: 'Measure particle size',
		text: 'From a 2D image of a single layer of particles. It gives you the diameter for the 3D segmentation.',
		isOptional: true,
	}] : []),
	{
		title: 'Segment particles in 3D',
		text: !versions || isBiomatchaAvailable(versions)
			? 'From a .tif stack. Use Watershed for binarized images, and Cellpose AI for all others.'
			: 'From a binarized .tif stack.',
	},
	{
		title: 'Analyze pores with LOVAMAP',
		text: 'From your segmentation, or from your own .json or .dat file.',
		isBeta: true,
	},
];

const RunLandingHero: React.FC<RunLandingHeroProps> = ({ isLoggedIn, onCtaClick, toolVersions }) => (
	// On wide screens, the steps are on the right
	<div className="grid gap-x-12 gap-y-10 lg:grid-cols-2 lg:grid-rows-[auto_1fr]">
		<div>
			<p className="text-gray-600">
				From microscope images to pore analysis, in your browser. Your results are stored, so you can come back to them or download them.
			</p>
			<button onClick={onCtaClick} className="button-secondary mt-5">
				{isLoggedIn ? 'Go to Jobs' : 'Log in to get started'}
			</button>
		</div>

		<section className="rounded-xl bg-white p-6 shadow-sm lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
			<h2 className="text-lg font-semibold text-gray-900">How it works</h2>
			<ol className="mt-5 space-y-6">
				{getSteps(toolVersions).map(({ title, text, isOptional, isBeta }, index) => (
					<li key={title} className="flex gap-4">
						<span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-link-200 text-sm font-semibold text-white" aria-hidden="true">
							{index + 1}
						</span>
						<div>
							<h3 className="font-medium leading-7 text-gray-900">
								{title}
								{isOptional && <span className="ml-2 text-sm font-normal text-gray-500">optional</span>}
								{isBeta && (
									<span className="ml-2 inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 align-middle text-[10px] font-semibold uppercase leading-none tracking-wide text-amber-700">
										Beta
									</span>
								)}
							</h3>
							<p className="text-sm text-gray-600">{text}</p>
						</div>
					</li>
				))}
			</ol>
			<p className="mt-6 border-t border-gray-100 pt-4 text-sm text-gray-500">
				You can also view your particles and pores as 3D meshes in the browser.
			</p>
		</section>

		<RunItYourself />

		<section className="flex flex-col gap-4 border-t border-gray-200 pt-6 md:flex-row md:items-center md:justify-between lg:col-span-2">
			<div>
				<h2 className="text-sm font-semibold text-gray-700">Need help?</h2>
				<p className="mt-1 text-sm text-gray-600">
					Reach out, for example about simulations, a specific scaffold configuration or your experimental data.
				</p>
			</div>
			<a href="mailto:admin@lovamap.com" className="button-outline shrink-0 self-start md:self-auto">
				<FaEnvelope className="mr-2" aria-hidden="true" />
				Contact us
			</a>
		</section>
	</div>
);

export default RunLandingHero;
