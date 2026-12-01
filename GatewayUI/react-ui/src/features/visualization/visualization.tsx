import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { observer } from 'mobx-react-lite';
import { useStore } from '../../app/stores/store';
import { useParams } from 'react-router-dom';
import History from '../../app/helpers/History';
import useUndoShortcut from '../../app/common/hooks/undo';
import CanvasViewer, { CanvasViewerHandle } from './canvas-viewer';
import { AxesSettings, DEFAULT_AXES_SETTINGS } from './axes-overlay';
import InfoPanel from './info-panel';
import HiddenPanel from './hidden-panel';
import SelectedPanel from './selected-panel';
import * as THREE from 'three';
import UpdateDomainModal from './update-domain-modal';
import ScreenshotViewer from './screenshot-viewer';
import { ImageToCreate } from '../../app/models/image';
import PoresPanel from './pores-panel';
import ParticlesPanel from './particles-panel';
import { useUndoManager } from '../../app/common/hooks/useUndoManager';
import AcknowledgementModal from '../acknowledgement/acknowledgement-modal';
import { useMediaQuery } from '../../app/common/hooks/useMediaQuery';
import { useOnClickOutside } from '../../app/common/hooks/useOnClickOutside';
import MobileToolbar, { MobileTab } from './mobile-toolbar';
import BottomSheet from './bottom-sheet';
import MobileFloatingChips from './mobile-floating-chips';
import { buildPoreColorMap } from './testing/pore-color-testing';
import AISearchBar from '../../app/common/ai-search-bar/ai-seach-bar';
import { DEFAULT_CATEGORY, SearchCategory, categoryToPreFilter } from '../../app/common/ai-search-bar/search-categories';
import { SearchResultsDropdown } from '../../app/common/ai-search-bar/search-results-dropdown';
import { ScaffoldGroup } from '../../app/models/scaffoldGroup';
import toast from 'react-hot-toast';
import { FaCamera, FaCube, FaUndo } from 'react-icons/fa';
import LoadingSpinner from '../../app/common/loading-spinner/loading-spinner';
import Tag from '../../app/common/tag/tag';
import { getStiffnessLabel } from '../../constants/particle-stiffnesses';

const Visualization: React.FC = () => {
	// Store access
	const { domainStore, userStore, scaffoldGroupStore, resourceStore } = useStore();
	const params = useParams<{ scaffoldId?: string }>();

	// State
	const [selectedScaffoldId, setSelectedScaffoldId] = useState<number | null>(null);
	const [selectedScaffoldGroupId, setSelectedScaffoldGroupId] = useState<number | null>(null);
	const [scaffoldIdForScreenshot, setScaffoldIdForScreenshot] = useState<number | null>(null);
	const [selectedCategories, setSelectedCategories] = useState<number[]>([0]);

	const [hiddenByCategory, setHiddenByCategory] = useState<Record<number, Set<string>>>({ 0: new Set(), 1: new Set() });
	const [selectedByCategory, setSelectedByCategory] = useState<Record<number, { id: string, mesh: THREE.Mesh } | null>>({ 0: null, 1: null });
	const [isPanelOpen, setIsPanelOpen] = useState(false);
	const [isHiddenPanelOpen, setIsHiddenPanelOpen] = useState(false);

	const [isModalOpen, setIsModalOpen] = useState(false);
	// const [showHelp, setShowHelp] = useState(false);
	const [, setError] = useState<string | null>(null);
	const [isLoading, setIsLoading] = useState(false);
	const [showAcknowledgement, setShowAcknowledgement] = useState(false);
	const currentlyLoadingScaffoldIdRef = useRef<number | null>(null);
	const selectedScaffoldIdRef = useRef<number | null>(null);

  	const [showParticlesPanelOpen, setShowParticlesPanelOpen] = useState(false);
	const [showPoresPanelOpen, setShowPoresPanelOpen] = useState(true);
	const [showParticles, setShowParticles] = useState(true);
	const [showPores, setShowPores] = useState(true);
  	const [, setHasAutoHiddenEdgePores] = useState(false);
	const [areEdgePoresHidden, setAreEdgePoresHidden] = useState(false);
	const [isolatedPoreIds, setIsolatedPoreIds] = useState<string[] | null>(null);
	// const [dimAppliedOnce, setDimAppliedOnce] = useState(true);

	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const canvasViewerRef = useRef<CanvasViewerHandle>(null);
	const resolvedScaffoldId = params.scaffoldId ? parseInt(params.scaffoldId, 10) : null;
	const canEdit = userStore.user?.roles?.includes("administrator") ?? false;

	const particleDomain = domainStore.getActiveDomain(0);
	const poreDomain = domainStore.getActiveDomain(1);
	const particleUrl = domainStore.getActiveMeshUrl(0);
	const poreUrl = domainStore.getActiveMeshUrl(1);

	// const [dimmedParticles, setDimmedParticles] = useState(true);
	const [colorfulParticles, setColorfulParticles] = useState(false); // default false => uniform color
	const dimmedParticles = !colorfulParticles;
	const [particleColorMode, setParticleColorMode] = useState<'diameter' | 'uniform'>('diameter');
	const [particleUniformColor, setParticleUniformColor] = useState('#8a9bae');
	const [dimmedPores, ] = useState(false);
	const [poreOpacity, setPoreOpacity] = useState(1);
	const [particleOpacity, setParticleOpacity] = useState(1);
	const [userOverrideParticleOpacity, setUserOverrideParticleOpacity] = useState(false);
	// const [poreColor, setPoreColor] = useState(null);
	const [, setParticleColor] = useState(null);
	const [slicingActive, setSlicingActive] = useState(true);
	const [sliceXThreshold, setSliceXThreshold] = useState<number | null>(null);
	const [zUp, setZUp] = useState(false);
	const [axesSettings, setAxesSettings] = useState<AxesSettings>(DEFAULT_AXES_SETTINGS);
	const [exportScale, setExportScale] = useState(2);
	const [screenshotMenuOpen, setScreenshotMenuOpen] = useState(false);
	const [isCapturing, setIsCapturing] = useState(false);
	const screenshotMenuRef = useRef<HTMLDivElement>(null);
	useOnClickOutside(screenshotMenuRef, () => setScreenshotMenuOpen(false));
	// const [sliceHiddenParticleIds, setSliceHiddenParticleIds] = useState<Set<string>>(new Set());
	const [sliceDomainBounds, setSliceDomainBounds] = useState<{
		min: THREE.Vector3;
		max: THREE.Vector3;
		} | null>(null);

	// 0 = show baked-in pore colors from the GLB. > 0 = override with a
	// shuffled TS colormap (seed = this counter). Bump via the Randomize button.
	const [poreColorSeed, setPoreColorSeed] = useState(0);
	const [poreUniformColor, setPoreUniformColor] = useState<string | null>(null);

	const [screenshotCategory, setScreenshotCategory] = useState<number | null>(null);
	const autoHiddenForDomainRef = useRef<number | string | null>(null);
	const hasAttemptedLoadRef = useRef(false);
	const isBusy = isLoading || domainStore.isFetchingDomain || scaffoldGroupStore.isFetchingScaffoldGroup;

	const isMobile = useMediaQuery('(max-width: 767px)');
	const [activeMobileTab, setActiveMobileTab] = useState<MobileTab>(null);

	// AI search state
	const [searchResults, setSearchResults] = useState<ScaffoldGroup[]>([]);
	const [searching, setSearching] = useState(false);
	const [showSearchDropdown, setShowSearchDropdown] = useState(false);
	const [searchSelectionLoadingId, setSearchSelectionLoadingId] = useState<number | null>(null);
	const [searchCategory, setSearchCategory] = useState<SearchCategory>(DEFAULT_CATEGORY);
	const [replicateScrollOffset, setReplicateScrollOffset] = useState(0);

	// Auto-scroll replicate pills to keep the active one visible
	useEffect(() => {
		const ids = scaffoldGroupStore.selectedScaffoldGroup?.scaffoldIds;
		if (!ids || ids.length <= 5) return;
		const activeIdx = ids.indexOf(selectedScaffoldId ?? -1);
		if (activeIdx < 0) return;
		setReplicateScrollOffset(prev => {
			if (activeIdx < prev) return activeIdx;
			if (activeIdx >= prev + 5) return activeIdx - 4;
			return prev;
		});
	}, [selectedScaffoldId, scaffoldGroupStore.selectedScaffoldGroup?.scaffoldIds]);
	const searchContainerRef = useRef<HTMLDivElement>(null);

	// small helper - compare two Sets of strings for equality
	const setsEqual = (a?: Set<string>, b?: Set<string>) => {
		if (a === b) return true;
		if (!a || !b) return false;
		if (a.size !== b.size) return false;

		let equal = true;
		a.forEach(v => {
			if (!b.has(v)) equal = false;
		});

		return equal;
	};

	const defaultDimmedOptions = useMemo(() => ({
		color: '#8a9bae',
		opacity: 1,
		// #c6c9c5
	}), []);

	const loadDomainAndGroup = useCallback(async () => {
		hasAttemptedLoadRef.current = true;
		setIsLoading(true);
		let scaffoldId = selectedScaffoldIdRef.current ?? resolvedScaffoldId ?? 0;

		setHasAutoHiddenEdgePores(false);

		try {
			const actualId = await domainStore.visualizeDomain(scaffoldId, 0);
			if (actualId != null) {
				scaffoldId = actualId;
			}
			if (!scaffoldId) {
				setIsLoading(false);
				return;
			}
			selectedScaffoldIdRef.current = scaffoldId;
			setSelectedScaffoldId(scaffoldId);
		} catch (error) {
			console.error(error);
			return;
		}

		if (!scaffoldId) return;
		currentlyLoadingScaffoldIdRef.current = scaffoldId;

		try {
			const particleDomainId = domainStore.getActiveDomain(0)?.id;
			await Promise.all([
				// Branch 1: scaffold group → diameter
				scaffoldGroupStore.loadGroupForScaffoldId(scaffoldId).then(async (group) => {
					if (group) {
						setSelectedScaffoldGroupId(group.id);
						await scaffoldGroupStore.loadDiameterForScaffoldGroup(group.id);
					}
				}),
				// Branch 2: particles metadata
				domainStore.getDomainMetadata(0, particleDomainId),
				// Branch 3: pores mesh → pores metadata
				domainStore.visualizeDomain(scaffoldId, 1).then(async () => {
					const poreDomainId = domainStore.getActiveDomain(1)?.id;
					await domainStore.getDomainMetadata(1, poreDomainId);
				}).catch(err => {
					console.warn("Failed to load pores:", err);
				})
			]);

		} catch (error) {
			console.warn("Failed to load scaffold group", error);
		} finally {
			setIsLoading(false);
		}
	}, [resolvedScaffoldId, domainStore, scaffoldGroupStore]);

	const {
		addToHistory,
		undoLastAction,
		clearHistory
	} = useUndoManager({
		selectedByCategory,
		setSelectedByCategory,
		hiddenByCategory,
		setHiddenByCategory,
		setShowParticles,
		setShowPores,
		setAreEdgePoresHidden,
		setIsolatedPoreIds,
		onRestoreCamera: (position, target) => canvasViewerRef.current?.restoreCamera(position, target),
	});

	useUndoShortcut(undoLastAction);

	useEffect(() => {
		if (sliceDomainBounds && sliceXThreshold === null) {
			const minX = sliceDomainBounds.min.x;
			const maxX = sliceDomainBounds.max.x;
			const midpoint = (minX + maxX) / 2;
			setSliceXThreshold(midpoint);
			setSlicingActive(true);
		}
	}, [sliceDomainBounds, sliceXThreshold]);

	const poresMetadata = domainStore.getActiveMetadata(1)?.metadata;
	const poresDomainId = domainStore.getActiveDomain(1)?.id;

	const edgePoreIds = useMemo(() => {
		const ids = new Set<string>();
		if (!poresMetadata) return ids;
		Object.entries(poresMetadata).forEach(([id, meta]) => {
			if (typeof meta === "object" && meta && "edge" in meta && (meta as any).edge === 1) {
				ids.add(id);
			}
		});
		return ids;
	}, [poresMetadata]);

	const poreColorOverrideMap = useMemo(() => {
		const meta = domainStore.getActiveMetadata(1);
		if (!meta?.ids) return null;
		// Uniform color takes priority
		if (poreUniformColor) {
			const map: Record<string, string> = {};
			for (const id of meta.ids) map[id] = poreUniformColor;
			return map;
		}
		if (poreColorSeed === 0) return null;
		return buildPoreColorMap(meta.ids, undefined, { shuffleSeed: poreColorSeed });
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [poreColorSeed, poreUniformColor, poresMetadata, poresDomainId]);

	useEffect(() => {
		const category = 1; // pores
		const metadata = domainStore.getActiveMetadata(category);
		const domain = domainStore.getActiveDomain(category);

		// debug: show when the effect runs and what metadata/domain we saw
		// remove or lower verbosity later
		console.debug("[auto-hide effect] showPores:", showPores, "domainId:", domain?.id ?? domain?.scaffoldId, "metadataLoaded:", !!metadata);

		if (!showPores || !metadata) {
			// nothing to do yet
			return;
		}

		// stable key for this domain's metadata
		const domainKey = (domain && (domain.id ?? domain.scaffoldId)) ?? JSON.stringify(metadata?.metadata ?? {});

		if (autoHiddenForDomainRef.current === domainKey) {
			console.debug("[auto-hide effect] already applied for domainKey:", domainKey);
			return;
		}

		// build set of edge ids
		const edgeHidden = new Set<string>();
		Object.entries(metadata.metadata || {}).forEach(([id, meta]) => {
			if (typeof meta === "object" && meta && "edge" in meta && (meta as any).edge === 1) {
			edgeHidden.add(id);
			}
		});

		console.debug("[auto-hide effect] computed edgeHidden size:", edgeHidden.size);

		setHiddenByCategory(prev => {
			const prevSet = prev[category] ?? new Set<string>();

			if (setsEqual(prevSet, edgeHidden)) {
				// no visible change but mark that we've applied it for this domain
				autoHiddenForDomainRef.current = domainKey;
				setAreEdgePoresHidden(edgeHidden.size > 0);
				setHasAutoHiddenEdgePores(true);
				return prev;
			}

			const next = { ...prev, [category]: new Set(edgeHidden) };
			autoHiddenForDomainRef.current = domainKey;
			setAreEdgePoresHidden(edgeHidden.size > 0);
			setHasAutoHiddenEdgePores(true);
			return next;
		});
		// dependencies: metadata identity and domain id — NOT the whole store object
	}, [showPores, poresMetadata, poresDomainId, domainStore]);



	// useEffect(() => {
	// 	const category = 1; // Pores
	// 	const metadata = domainStore.getActiveMetadata(category);

	// 	if (showPores && metadata && !hasAutoHiddenEdgePores) {
	// 		const edgeHidden = new Set<string>();

	// 		Object.entries(metadata.metadata).forEach(([id, meta]) => {
	// 			if (typeof meta === "object" && meta && "edge" in meta && (meta as any).edge === 1) {
	// 				edgeHidden.add(id);
	// 			}
	// 		});

	// 		setHiddenByCategory(prev => ({
	// 			...prev,
	// 			[category]: edgeHidden,
	// 		}));

	// 		setAreEdgePoresHidden(true);
	// 		setHasAutoHiddenEdgePores(true);
	// 	}
	// }, [showPores, domainStore, hasAutoHiddenEdgePores]);

	const ensureDomainLoaded = useCallback(
		async (category: number) => {
			const existing = domainStore.getActiveDomain(category);
			if (existing) return;

			const scaffoldId = selectedScaffoldIdRef.current ?? resolvedScaffoldId;
			if (!scaffoldId) return;

			const loadedId = await domainStore.visualizeDomain(scaffoldId, category);
			if (loadedId != null) {
			await domainStore.getDomainMetadata(category, domainStore.getActiveDomain(category)?.id);
			}
		},
		[domainStore, resolvedScaffoldId]
	);

	useEffect(() => {
		loadDomainAndGroup();
	}, [selectedCategories, loadDomainAndGroup]);

	// useEffect(() => {
	// 	const shouldDimParticles = showParticles && showPores;

	// 	if (shouldDimParticles && !dimAppliedOnce) {
	// 		setDimmedParticles(true);
	// 		setParticleOpacity(defaultDimmedOptions.opacity);
	// 		setUserOverrideParticleOpacity(false);
	// 		setDimAppliedOnce(true); // mark as done
	// 	}
	// }, [showParticles, showPores, dimAppliedOnce, defaultDimmedOptions]);

	useEffect(() => {
		return () => {
			domainStore.clearDomainMesh(0);
			domainStore.clearDomainMesh(1);
		};
	}, [domainStore]);

	const toggleOpenParticlePorePanels = (category: number) => {
		if (category === 0) {
			setShowParticlesPanelOpen(true);
			setShowPoresPanelOpen(false);
		} else if (category === 1) {
			setShowPoresPanelOpen(true);
			setShowParticlesPanelOpen(false);
		}
	}

	const handleEntityClick = useCallback((category: number, particleId: string, particle: THREE.Mesh) => {
		if (!particle || !(particle instanceof THREE.Mesh)) return;

		toggleOpenParticlePorePanels(category);

		const currentlySelected = selectedByCategory[category];

		const particleMaterial = Array.isArray(particle.material)
			? particle.material[0]
			: particle.material;

		const prevState = {
			material: particleMaterial,
			visible: particle.visible,
			mesh: particle,
		};

		if (currentlySelected?.id === particleId) {
			addToHistory({
				type: "UNSELECT",
				category,
				particleId,
				previousState: {
					material: particleMaterial,
					visible: particle.visible,
					mesh: particle,
				}
			});
			setSelectedByCategory((prev) => ({ ...prev, [category]: null }));
      		return;
		}

		if (currentlySelected) {
			addToHistory({
				type: "SWITCH",
				category,
				particleId: currentlySelected.id,
				previousState: {
					material: Array.isArray(currentlySelected.mesh.material)
						? currentlySelected.mesh.material[0]
						: currentlySelected.mesh.material,
					visible: currentlySelected.mesh.visible,
					mesh: currentlySelected.mesh,
				},
				newState: {
					id: particleId,
					mesh: particle,
					material: Array.isArray(particle.material)
						? particle.material[0]
						: particle.material,
				},
			});
		} else {
			addToHistory({type: 'SELECT', category, particleId, previousState: prevState})
		}

		setSelectedByCategory((prev) => ({
			...Object.fromEntries(Object.keys(prev).map((key) => [key, null])),
			[category]: { id: particleId, mesh: particle }
		}));

	}, [addToHistory, selectedByCategory]);

	const handleEntityRightClick = (category: number, particleId: string, particle: THREE.Mesh) => {
		toggleOpenParticlePorePanels(category);

		setHiddenByCategory((prev) => {
			const newSet = new Set(prev[category]);
			const isCurrentlyHidden = newSet.has(particleId);
			const actionType = isCurrentlyHidden ? 'SHOW' : 'HIDE';

			if (isCurrentlyHidden) {
				newSet.delete(particleId);
			} else {
				newSet.add(particleId);
			}

			addToHistory({
				type: actionType,
				category,
				particleId,
				previousState: {
					visible: !isCurrentlyHidden, // what the state was before the toggle
				},
			});

			return { ...prev, [category]: newSet };
		});
	};

	const debugMode = false;
	const meshList = [];
	if (particleUrl) {
		meshList.push({
			url: particleUrl,
			category: 0,
			visible: showParticles,
			hiddenIds: hiddenByCategory[0],
			selectedEntity: selectedByCategory[0],
			onEntityClick: handleEntityClick,
			onEntityRightClick: handleEntityRightClick,
			dimmed: dimmedParticles,
			slicingActive,
  			sliceXThreshold: sliceXThreshold,
			opacity: userOverrideParticleOpacity ? particleOpacity : undefined,
			dimmedOptions: dimmedParticles && particleColorMode === 'uniform'
				? { color: particleUniformColor, opacity: defaultDimmedOptions.opacity }
				: defaultDimmedOptions,
			debugMode: debugMode,
			diameterValues: dimmedParticles && particleColorMode === 'uniform'
				? undefined
				: scaffoldGroupStore.diameterValues,
			idToIndex: domainStore.getActiveMetadata(0)?.id_to_index,
		});
	}
	if (poreUrl) {
		meshList.push({
			url: poreUrl,
			category: 1,
			visible: showPores,
			hiddenIds: hiddenByCategory[1],
			selectedEntity: selectedByCategory[1],
			onEntityClick: handleEntityClick,
			onEntityRightClick: handleEntityRightClick,
			dimmed: dimmedPores,
			// Pores do NOT participate in slicing – omit slicingActive and sliceXThreshold
			opacity: poreOpacity,
			dimmedOptions: defaultDimmedOptions,
			debugMode: debugMode,
			colorOverrideMap: poreColorOverrideMap
		});
	}

	const toggleVisibility = (id: string, category: number) => {
		setHiddenByCategory(prev => {
			const newSet = new Set(prev[category]);
			const wasHidden = newSet.has(id);
			const actionType = wasHidden ? 'SHOW' : 'HIDE';

			if (wasHidden) {
				newSet.delete(id);
			} else {
				newSet.add(id);
			}

			addToHistory({
				type: actionType,
				category,
				particleId: id,
				previousState: { visible: !wasHidden }, // what it was before
			});

			return { ...prev, [category]: newSet };
		});
	};

	const handleToggleHideEdgePores = (hide: boolean) => {
		const metadata = domainStore.getActiveMetadata(1);
		if (!metadata) return;

		const newHidden = new Set(hiddenByCategory[1]);

		Object.entries(metadata.metadata).forEach(([id, meta]) => {
			if (typeof meta === "object" && meta && "edge" in meta && (meta as any).edge === 1) {
				if (hide) {
					newHidden.add(id);
				} else {
					newHidden.delete(id);
				}
			}
		});

		addToHistory({
			type: 'TOGGLE_EDGE_PORES',
			category: 1,
			previousState: areEdgePoresHidden,
		});

		setHiddenByCategory(prev => ({ ...prev, 1: newHidden }));
		setAreEdgePoresHidden(hide);
	};

	const handleToggleShowParticles = (value: boolean) => {
		addToHistory({
			type: 'TOGGLE_MESH_VISIBILITY',
			category: 0,
			previousState: showParticles,
		});
		setShowParticles(value);
	};

	const handleToggleShowPores = (value: boolean) => {
		addToHistory({
			type: 'TOGGLE_MESH_VISIBILITY',
			category: 1,
			previousState: showPores,
		});
		setShowPores(value);
		setUserOverrideParticleOpacity(false);
		if (!value) setIsolatedPoreIds(null);
	};

	const handleIsolatePores = (ids: string[]) => {
		const meta = domainStore.getActiveMetadata(1);
		const allKeys = meta?.metadata ? Object.keys(meta.metadata) : null;
		if (!allKeys || ids.length === 0) return;

		addToHistory({
			type: 'ISOLATE_PORE',
			category: 1,
			previousState: {
				hiddenIds: new Set(hiddenByCategory[1]),
				isolatedPoreIds,
			},
		});

		const keepSet = new Set(ids);
		const newHidden = new Set(allKeys.filter(k => !keepSet.has(k)));
		setHiddenByCategory(prev => ({ ...prev, 1: newHidden }));
		setIsolatedPoreIds(ids);
		setShowParticles(false);
	};

	const handleUnisolatePore = () => {
		addToHistory({
			type: 'ISOLATE_PORE',
			category: 1,
			previousState: {
				hiddenIds: new Set(hiddenByCategory[1]),
				isolatedPoreIds,
			},
		});

		if (areEdgePoresHidden && edgePoreIds.size > 0) {
			setHiddenByCategory(prev => ({ ...prev, 1: new Set(edgePoreIds) }));
		} else {
			setHiddenByCategory(prev => ({ ...prev, 1: new Set() }));
		}
		setIsolatedPoreIds(null);
		setShowParticles(true);
	};

	// Core reset+load for switching the viewer to a new scaffold id. Shared
	// by the InfoPanel dropdown and the AI search bar selection.
	const switchToScaffold = useCallback(async (newScaffoldId: number) => {
		// Clear all existing domain state
		domainStore.clearDomainMesh(0);
		domainStore.clearDomainMesh(1);

		// Reset local state
		selectedScaffoldIdRef.current = newScaffoldId;
		setSelectedScaffoldId(newScaffoldId);
		setSelectedByCategory((prev) => ({
		...Object.fromEntries(Object.keys(prev).map((key) => [key, null]))
		}));
		setHiddenByCategory({ 0: new Set(), 1: new Set() });
		setScaffoldIdForScreenshot(null);
		setHasAutoHiddenEdgePores(false);
		autoHiddenForDomainRef.current = null;
		// Reset slice state so new scaffold computes fresh bounds/midpoint
		setSliceDomainBounds(null);
		setSliceXThreshold(null);
		setShowParticles(true);
		setShowPores(true);
		setIsolatedPoreIds(null);
		setPoreColorSeed(0);
		clearHistory();

		await loadDomainAndGroup();
	}, [domainStore, clearHistory, loadDomainAndGroup]);

	const runSearch = async (query: string) => {
		setSearching(true);
		setShowSearchDropdown(true);
		const pre = categoryToPreFilter(searchCategory);
		await scaffoldGroupStore.searchScaffoldGroups(query, {
			isSimulated: pre.isSimulated,
			shapeTagNames: pre.shapeTagName ? [pre.shapeTagName] : undefined,
		});
		setSearchResults(scaffoldGroupStore.segmentedScaffoldGroups.exact || []);
		setSearching(false);
	};

	const loadCategoryResults = async (cat: SearchCategory) => {
		if (cat.key === 'all') {
			setSearchResults([]);
			setShowSearchDropdown(false);
			return;
		}
		setSearching(true);
		setShowSearchDropdown(true);
		const pre = categoryToPreFilter(cat);
		let tagsForFilter;
		if (pre.shapeTagName) {
			const tags = await resourceStore.getAutogeneratedTags();
			const match = tags?.find(
				t => t.referenceProperty === 'shape' && t.name.toLowerCase() === pre.shapeTagName!.toLowerCase()
			);
			if (match) tagsForFilter = [match];
		}
		// TODO: paginate when scaffold groups > ~200
		const groups = await scaffoldGroupStore.getPublicScaffoldGroups({
			restrictToPublicationDataset: false,
			isSimulated: pre.isSimulated ?? null,
			selectedTags: tagsForFilter,
		});
		setSearchResults(groups || []);
		setSearching(false);
	};

	const handleCategoryChange = async (cat: SearchCategory, currentInput: string) => {
		setSearchCategory(cat);
		if (currentInput.trim().length > 0) return;
		await loadCategoryResults(cat);
	};

	const handleSelectFromSearch = async (groupId: number) => {
		const group = searchResults.find(g => g.id === groupId);
		if (!group) return;
		const targetScaffoldId =
			group.scaffoldIdsWithDomains?.[0] || group.scaffoldIds?.[0];
		if (!targetScaffoldId) {
			toast.error('This scaffold group has no viewable mesh.');
			return;
		}
		setSearchSelectionLoadingId(groupId);
		try {
			scaffoldGroupStore.setSelectedScaffoldGroup(group);
			await switchToScaffold(targetScaffoldId);
		} finally {
			setSearchSelectionLoadingId(null);
			setShowSearchDropdown(false);
		}
	};

	useEffect(() => {
		const handleClickOutside = (event: MouseEvent) => {
			if (
				searchContainerRef.current &&
				!searchContainerRef.current.contains(event.target as Node)
			) {
				setShowSearchDropdown(false);
			}
		};
		document.addEventListener('mousedown', handleClickOutside);
		return () => document.removeEventListener('mousedown', handleClickOutside);
	}, []);

	const handleResetCamera = () => {
		const prev = canvasViewerRef.current?.resetCamera();
		if (prev) {
			addToHistory({ type: 'RESET_CAMERA', previousState: prev });
		}
		// Unselect any selected entity
		setSelectedByCategory((prev) => {
			const cleared: Record<number, null> = {};
			for (const key of Object.keys(prev)) cleared[key as any] = null;
			return cleared;
		});
	};

	const handleResetOverrides = () => {
		setParticleOpacity(1);
		setUserOverrideParticleOpacity(false);
		setColorfulParticles(false);
		setParticleColor(null);
		setParticleColorMode('diameter');
		setParticleUniformColor('#8a9bae');
		// Reset slice to midpoint
		if (sliceDomainBounds) {
			const midpoint = (sliceDomainBounds.min.x + sliceDomainBounds.max.x) / 2;
			setSlicingActive(true);
			setSliceXThreshold(midpoint);
		}
	}

	const handleScreenshotUpload = async (blob: Blob) => {
		if (!selectedScaffoldGroupId || screenshotCategory == null) return;
		try {
			const image: ImageToCreate = {
				scaffoldGroupId: selectedScaffoldGroupId,
				scaffoldId: selectedScaffoldId,
				file: new File([blob], `scaffold-${selectedScaffoldId}.png`, { type: 'image/png' }),
				category: screenshotCategory,
			};
			await scaffoldGroupStore.uploadImageForScaffoldGroup(selectedScaffoldGroupId, image);
		} catch (err) {
			console.error("Thumbnail upload failed", err);
		} finally {
			setScaffoldIdForScreenshot(null);
			setScreenshotCategory(null);
			setIsLoading(false);
		}
	};

  	const handleFormSubmit = async (
		e: React.FormEvent,
		payload: {
			category: number;
			voxelSize: number | null;
			domainSize: [number | null, number | null, number | null];
			selectedFile?: File | null;
			metadataFile?: File | null;
		}
		) => {
		e.preventDefault();

		if (selectedScaffoldId === null) return;
		let triggerScreenshot = false;

		try {
			setIsLoading(true);

			const formattedDomainSize = payload.domainSize.every((v) => v !== null)
			? `[${payload.domainSize.join(",")}]`
			: undefined;

			if (!payload.selectedFile) throw new Error("No mesh ile selected.")

			await domainStore.uploadDomainMesh(
				selectedScaffoldId,
				payload.selectedFile,
				payload.category,
				payload.voxelSize || undefined,
				formattedDomainSize,
				payload.metadataFile
			);

			await domainStore.visualizeDomain(selectedScaffoldId, payload.category, true);
			await domainStore.getDomainMetadata(payload.category, domainStore.getActiveDomain(payload.category)?.id);

			console.log("[Handle Form Submit]:", payload);

			const numericCategory = Number(payload.category);

			if (numericCategory === 0 || numericCategory === 1) {
				console.log(`TRIGGERING SCREENSHOT: ${payload.category}`);
				triggerScreenshot = true;
				setScaffoldIdForScreenshot(selectedScaffoldId);
				setScreenshotCategory(payload.category);
			}

			setIsModalOpen(false); // close modal
		} catch (error) {
			console.error("Upload failed", error);
			setError("Upload failed. Please try again.");
		} finally {
			// Refresh that domain after upload
			if (!triggerScreenshot) {
				setIsLoading(false);
			}
		}
	};

	const handleMobileTabChange = async (tab: MobileTab) => {
		if (tab === 'particles') {
			await ensureDomainLoaded(0);
		} else if (tab === 'pores') {
			await ensureDomainLoaded(1);
		}
		setActiveMobileTab(tab);
	};

	const handleManualScreenshot = () => setShowAcknowledgement(true);

	// Pixel size of the WebGL canvas (already includes devicePixelRatio).
	const baseCanvasSize = canvasRef.current
		? { w: canvasRef.current.width, h: canvasRef.current.height }
		: null;
	const SCREENSHOT_OPTIONS = [
		{ scale: 1, label: 'Screen' },
		{ scale: 2, label: 'High' },
		{ scale: 3, label: 'Print' },
		{ scale: 4, label: 'Max' },
	];
	const handlePickScreenshotScale = (scale: number) => {
		setExportScale(scale);
		setScreenshotMenuOpen(false);
		setShowAcknowledgement(true);
	};

	const handleConfirmAcknowledgement = async () => {
		setShowAcknowledgement(false);
		const download = (blob: Blob | null) => {
			if (!blob) return;
			const url = URL.createObjectURL(blob);
			const link = document.createElement("a");
			link.href = url;
			link.download = `scaffold-${selectedScaffoldId}.png`;
			link.click();
			URL.revokeObjectURL(url);
		};
		setIsCapturing(true);
		try {
			// Let the "Saving…" state paint before the (synchronous) tiled render
			// blocks the main thread.
			await new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
			// High-res render with the axes overlay composited in.
			const blob = await canvasViewerRef.current?.captureImage(exportScale);
			if (blob) { download(blob); return; }
			canvasRef.current?.toBlob(download, "image/png");
		} catch (e) {
			console.error("High-res capture failed, falling back to on-screen canvas:", e);
			canvasRef.current?.toBlob(download, "image/png");
		} finally {
			setIsCapturing(false);
		}
	};

	const meshMissing = !isBusy && meshList.length === 0 && hasAttemptedLoadRef.current;

	// active category: particles - 0, pores = 1
	const activeCategory =
		showParticlesPanelOpen ? 0 :
		showPoresPanelOpen ? 1 :
		0;
	const activeSelected = selectedByCategory[activeCategory];
	const activeHidden = hiddenByCategory[activeCategory];
	const activeMetadata = domainStore.getActiveMetadata(activeCategory);
	const isActiveCategoryVisible = activeCategory === 0 ? showParticles : activeCategory === 1 ? showPores : false;

	return (
		<div className={`relative w-full h-[calc(100vh-4rem)] mt-8 -mb-8 overflow-hidden flex flex-col ${isMobile ? 'ml-0 pb-14' : 'ml-2'}`}>
			{/* Header: title, subtitle, search */}
			<div className="flex-shrink-0 px-2 pb-3 md:pb-5">
				<h1 className="text-xl md:text-3xl font-bold text-gray-900 leading-tight">
					LOVAMAP playground
				</h1>
				<p className="text-sm md:text-base text-gray-700 mt-1 py-2">
					Rotate, select, hide, slice, zoom and get the details about the particle scaffolds and pores in our library
				</p>
				<div
					ref={searchContainerRef}
					className="relative w-full md:max-w-[36rem] mt-4 md:mt-5 pb-2"
				>
					<AISearchBar
						onSearch={runSearch}
						onClear={() => loadCategoryResults(searchCategory)}
						onClick={() => {
							if (searchResults.length > 0) setShowSearchDropdown(true);
						}}
						category={searchCategory}
						onCategoryChange={handleCategoryChange}
					/>
					{showSearchDropdown && (
						<SearchResultsDropdown
							results={searchResults}
							isLoading={searching}
							onSelect={handleSelectFromSearch}
							loadingSelection={searchSelectionLoadingId}
						/>
					)}
				</div>

				{/* Context strip: scaffold name + tags | replicate pills */}
				{scaffoldGroupStore.selectedScaffoldGroup && !isBusy && (
					<div className="flex flex-wrap items-center justify-between gap-2 mt-3 bg-white bg-opacity-80 border border-gray-200 rounded-lg px-3 py-2 shadow-sm">
						<div className="flex flex-wrap items-center gap-2 min-w-0">
							<span className="font-semibold text-sm text-gray-900">
								{scaffoldGroupStore.selectedScaffoldGroup.name ?? 'Unnamed'}
							</span>
							{scaffoldGroupStore.selectedScaffoldGroup.tags?.map((tag, i) => (
								<Tag key={i} text={tag} displayText={getStiffnessLabel(tag)} />
							))}
						</div>
						{(() => {
							const ids = scaffoldGroupStore.selectedScaffoldGroup!.scaffoldIds;
							if (ids.length <= 1) return null;
							const maxVisible = 5;
							const needsPaging = ids.length > maxVisible;
							// useEffect handles auto-scroll when active replicate changes;
							// here we just clamp to valid range
							const startIdx = needsPaging ? Math.max(0, Math.min(replicateScrollOffset, ids.length - maxVisible)) : 0;
							const visibleIds = needsPaging ? ids.slice(startIdx, startIdx + maxVisible) : ids;

							return (
								<div className="flex items-center gap-1">
									<span className="text-xs text-gray-500 mr-1">Replicate</span>
									{needsPaging && (
										<button
											onClick={() => setReplicateScrollOffset(Math.max(0, startIdx - 1))}
											disabled={startIdx === 0}
											className={`px-1 py-0.5 text-xs ${startIdx === 0 ? 'text-gray-300' : 'text-gray-500 hover:text-gray-800'}`}
										>
											&#8249;
										</button>
									)}
									{visibleIds.map((id) => (
										<button
											key={id}
											onClick={() => switchToScaffold(id)}
											className={`px-2 py-0.5 text-xs rounded-full border transition ${
												id === selectedScaffoldId
													? 'bg-link-300 text-white border-link-300'
													: 'bg-white text-gray-700 border-gray-300 hover:border-link-300'
											}`}
										>
											{ids.indexOf(id) + 1}
										</button>
									))}
									{needsPaging && (
										<button
											onClick={() => setReplicateScrollOffset(Math.min(ids.length - maxVisible, startIdx + 1))}
											disabled={startIdx + maxVisible >= ids.length}
											className={`px-1 py-0.5 text-xs ${startIdx + maxVisible >= ids.length ? 'text-gray-300' : 'text-gray-500 hover:text-gray-800'}`}
										>
											&#8250;
										</button>
									)}
								</div>
							);
						})()}
					</div>
				)}
			</div>

			{/* Canvas area with floating panels */}
			<div className="relative flex-1 min-h-0 w-full overflow-hidden pt-2">
				<div className="absolute left-0 right-0 -top-[10%] h-[110%] rounded-lg">
					{isBusy && (
						<div className="h-full w-full flex items-center justify-center">
							<LoadingSpinner text="Loading mesh..." />
						</div>
					)}
					{!isBusy && meshList.length > 0 && (
						<div className="h-full w-full">
							<CanvasViewer
								ref={canvasViewerRef}
								meshes={meshList}
								onSliceBoundsComputed={setSliceDomainBounds}
								onCanvasCreated={(el) => canvasRef.current = el}
								zUp={zUp}
								onToggleZUp={() => setZUp(prev => !prev)}
								axesSettings={axesSettings}
								onAxesSettingsChange={setAxesSettings}
							/>
						</div>
					)}
					{meshMissing && (
						<div className="h-full w-full flex flex-col items-center justify-center gap-3">
							<div className="text-gray-700 text-base md:text-lg">This mesh does not exist</div>
							<button
								className="button-outline"
								onClick={() => History.push('/explore')}
							>
								Browse Scaffolds
							</button>
						</div>
					)}
				</div>

			{/* Floating buttons (desktop only) */}
			{!isMobile && !meshMissing && (
				<div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2">
					<button
						onClick={handleResetCamera}
						title="Reset camera view"
						className="bg-white shadow-lg rounded-full px-4 py-2 flex items-center gap-2 hover:shadow-xl transition"
					>
						<span className="text-sm font-medium text-gray-800">Reset view</span>
						<FaUndo className="text-gray-600" />
					</button>
					<div ref={screenshotMenuRef} className="relative">
						<button
							onClick={() => setScreenshotMenuOpen(o => !o)}
							disabled={isCapturing}
							title="Screenshot"
							className={`bg-white shadow-lg rounded-full px-4 py-2 flex items-center gap-2 transition ${isCapturing ? 'cursor-wait' : 'hover:shadow-xl'}`}
						>
							<span className="text-sm font-medium text-gray-800">{isCapturing ? 'Saving…' : 'Screenshot'}</span>
							{isCapturing ? (
								<svg className="animate-spin h-4 w-4 text-gray-600" viewBox="0 0 24 24">
									<circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
									<path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
								</svg>
							) : (
								<FaCamera className="text-gray-600" />
							)}
						</button>
						{screenshotMenuOpen && (
							<div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 w-56 bg-white rounded-xl shadow-xl border border-gray-200 py-1.5">
								<div className="px-3 pt-1 pb-1.5 text-xs font-semibold text-gray-500 uppercase tracking-wide">
									Download resolution
								</div>
								{SCREENSHOT_OPTIONS.map(({ scale, label }) => (
									<button
										key={scale}
										onClick={() => handlePickScreenshotScale(scale)}
										className={`w-full px-3 py-1.5 flex items-center justify-between text-sm hover:bg-gray-100 transition ${scale === exportScale ? 'text-gray-900 font-medium' : 'text-gray-700'}`}
									>
										<span>{label} <span className="text-gray-400">({scale}×)</span></span>
										<span className="tabular-nums text-gray-500 text-xs">
											{baseCanvasSize ? `${baseCanvasSize.w * scale} × ${baseCanvasSize.h * scale}` : ''}
										</span>
									</button>
								))}
								<div className="px-3 pt-1.5 pb-1 text-xs text-gray-400 border-t border-gray-100 mt-1">
									PNG, same framing as on screen
								</div>
							</div>
						)}
					</div>
					<button
						onClick={() => setAxesSettings(s => ({ ...s, show: !s.show }))}
						title="Show/hide labelled axes (more options under the camera panel)"
						className={`shadow-lg rounded-full px-4 py-2 flex items-center gap-2 hover:shadow-xl transition ${axesSettings.show ? 'bg-gray-800 text-white' : 'bg-white text-gray-800'}`}
					>
						<span className="text-sm font-medium">Axes</span>
						<FaCube className={axesSettings.show ? 'text-white' : 'text-gray-600'} />
					</button>
				</div>
			)}

			{/* Desktop panels */}
			{!isMobile && !meshMissing && (
				<>
					<div className="absolute top-1 left-0 z-20 space-y-1 ml-2">
						<SelectedPanel
							selectedDomainEntity={activeSelected}
							domainCategory={activeCategory}
							onUnselect={() => setSelectedByCategory(prev => ({ ...prev, [activeCategory]: null }))}
							domainMetadata={activeMetadata}
							scaffoldGroup={scaffoldGroupStore.selectedScaffoldGroup}
						/>
						{activeCategory != null && isActiveCategoryVisible && (
							<HiddenPanel
								isOpen={isHiddenPanelOpen}
								toggleOpen={() => setIsHiddenPanelOpen(!isHiddenPanelOpen)}
								category={activeCategory}
								hiddenIds={activeHidden}
								edgePoreIds={activeCategory === 1 ? edgePoreIds : undefined}
								onShowAll={() => {
									setHiddenByCategory((prev) => {
										const prevHidden = new Set(prev[activeCategory]);
										addToHistory({
											type: 'SHOW_ALL',
											category: activeCategory,
											previousState: { hiddenIds: prevHidden },
										});
										// For pores: if edge pores are hidden, keep them hidden
										if (activeCategory === 1 && areEdgePoresHidden && edgePoreIds.size > 0) {
											return { ...prev, [activeCategory]: new Set(edgePoreIds) };
										}
										return { ...prev, [activeCategory]: new Set() };
									});
									if (activeCategory === 1) setIsolatedPoreIds(null);
								}}
								onToggleVisibility={(id) => toggleVisibility(id, activeCategory)}
							/>
						)}
					</div>
					<div className="absolute top-1 right-0 z-20 space-y-1 max-h-[90%] overflow-y-auto px-3 pb-5">
						<InfoPanel
							isOpen={isPanelOpen}
							toggleOpen={() => setIsPanelOpen(!isPanelOpen)}
							scaffoldGroup={scaffoldGroupStore.selectedScaffoldGroup}
							selectedScaffoldId={selectedScaffoldId}
							isLoading={scaffoldGroupStore.isFetchingScaffoldGroup}
						/>

						<ParticlesPanel
							isOpen={showParticlesPanelOpen}
							togglePanelOpen={async () => {
								if (!showParticlesPanelOpen) {
									await ensureDomainLoaded(0);
									setShowParticlesPanelOpen(true);
									setShowPoresPanelOpen(false);
								} else {
									setShowParticlesPanelOpen(false);
								}
							}}
							sliceDomainBounds={sliceDomainBounds}
							canEdit={canEdit}
							onEditClick={() => setIsModalOpen(true)}
							domain={particleDomain}
							colorful={colorfulParticles}
							setColorful={setColorfulParticles}
							visible={showParticles}
							onToggleVisibility={() => {handleToggleShowParticles(!showParticles)}}
							opacity={particleOpacity}
							setOpacity={(value: number) => {
								setParticleOpacity(value);
								setUserOverrideParticleOpacity(true);
								if (value === 0 && showParticles) {
									setShowParticles(false);
								} else if (value > 0 && !showParticles) {
									setShowParticles(true);
								}
							}}
							slicingActive={slicingActive}
							setSlicingActive={setSlicingActive}
							sliceXThreshold={sliceXThreshold}
							setSliceXThreshold={setSliceXThreshold}
							onResetOverrides={handleResetOverrides}
							particleColorMode={particleColorMode}
							setParticleColorMode={setParticleColorMode}
							particleUniformColor={particleUniformColor}
							setParticleUniformColor={setParticleUniformColor}
						/>

						<PoresPanel
							isOpen={showPoresPanelOpen}
							togglePanelOpen={async () => {
								if (!showPoresPanelOpen) {
									await ensureDomainLoaded(1);
									setShowPoresPanelOpen(true);
									setShowParticlesPanelOpen(false);
								} else {
									setShowPoresPanelOpen(false);
								}
							}}
							canEdit={canEdit}
							onEditClick={() => setIsModalOpen(true)}
							domain={poreDomain}
							visible={showPores}
							onToggleVisibility={() => {handleToggleShowPores(!showPores)}}
							areEdgePoresHidden={areEdgePoresHidden}
							onToggleHideEdgePores={handleToggleHideEdgePores}
							onRefreshColors={() => { setPoreUniformColor(null); setPoreColorSeed(s => s + 1); }}
							onIsolatePores={handleIsolatePores}
							onUnisolatePore={handleUnisolatePore}
							isolatedPoreIds={isolatedPoreIds}
							allPoreIds={domainStore.getActiveMetadata(1)?.metadata ? Object.keys(domainStore.getActiveMetadata(1)!.metadata) : undefined}
							uniformColor={poreUniformColor}
							onSetUniformColor={setPoreUniformColor}
							opacity={poreOpacity}
							setOpacity={(value: number) => {
								setPoreOpacity(value);
								if (value === 0 && showPores) {
									setShowPores(false);
								} else if (value > 0 && !showPores) {
									setShowPores(true);
								}
							}}
						/>
					</div>
				</>
			)}
			</div>
			{/* /canvas area */}

			{/* Mobile layout */}
			{isMobile && (
				<>
					{!meshMissing && (
					<MobileFloatingChips
						activeCategory={activeCategory}
						selectedEntity={activeSelected}
						onUnselect={() => setSelectedByCategory(prev => ({ ...prev, [activeCategory]: null }))}
						domainMetadata={activeMetadata}
						scaffoldGroup={scaffoldGroupStore.selectedScaffoldGroup}
						hiddenIds={activeHidden}
						isHiddenPanelOpen={isHiddenPanelOpen}
						toggleHiddenPanel={() => setIsHiddenPanelOpen(!isHiddenPanelOpen)}
						onShowAll={() => {
							setHiddenByCategory((prev) => {
								const prevHidden = new Set(prev[activeCategory]);
								addToHistory({
									type: 'SHOW_ALL',
									category: activeCategory,
									previousState: { hiddenIds: prevHidden },
								});
								if (activeCategory === 1 && areEdgePoresHidden && edgePoreIds.size > 0) {
									return { ...prev, [activeCategory]: new Set(edgePoreIds) };
								}
								return { ...prev, [activeCategory]: new Set() };
							});
							if (activeCategory === 1) setIsolatedPoreIds(null);
						}}
						edgePoreIds={activeCategory === 1 ? edgePoreIds : undefined}
						onToggleVisibility={(id) => toggleVisibility(id, activeCategory)}
						isActiveCategoryVisible={isActiveCategoryVisible}
					/>
					)}

					<BottomSheet
						isOpen={activeMobileTab === 'info'}
						onClose={() => setActiveMobileTab(null)}
					>
						<InfoPanel
							isOpen={true}
							toggleOpen={() => {}}
							scaffoldGroup={scaffoldGroupStore.selectedScaffoldGroup}
							selectedScaffoldId={selectedScaffoldId}
							onScreenshot={handleManualScreenshot}
							isLoading={scaffoldGroupStore.isFetchingScaffoldGroup}
							className="w-full bg-transparent shadow-none p-0"
						/>
					</BottomSheet>

					<BottomSheet
						isOpen={activeMobileTab === 'particles'}
						onClose={() => setActiveMobileTab(null)}
					>
						<ParticlesPanel
							isOpen={true}
							togglePanelOpen={() => {}}
							sliceDomainBounds={sliceDomainBounds}
							canEdit={canEdit}
							onEditClick={() => setIsModalOpen(true)}
							domain={particleDomain}
							colorful={colorfulParticles}
							setColorful={setColorfulParticles}
							visible={showParticles}
							onToggleVisibility={() => {handleToggleShowParticles(!showParticles)}}
							opacity={particleOpacity}
							setOpacity={(value: number) => {
								setParticleOpacity(value);
								setUserOverrideParticleOpacity(true);
								if (value === 0 && showParticles) {
									setShowParticles(false);
								} else if (value > 0 && !showParticles) {
									setShowParticles(true);
								}
							}}
							slicingActive={slicingActive}
							setSlicingActive={setSlicingActive}
							sliceXThreshold={sliceXThreshold}
							setSliceXThreshold={setSliceXThreshold}
							onResetOverrides={handleResetOverrides}
							particleColorMode={particleColorMode}
							setParticleColorMode={setParticleColorMode}
							particleUniformColor={particleUniformColor}
							setParticleUniformColor={setParticleUniformColor}
							className="w-full bg-transparent shadow-none p-0"
						/>
					</BottomSheet>

					<BottomSheet
						isOpen={activeMobileTab === 'pores'}
						onClose={() => setActiveMobileTab(null)}
					>
						<PoresPanel
							isOpen={true}
							togglePanelOpen={() => {}}
							canEdit={canEdit}
							onEditClick={() => setIsModalOpen(true)}
							domain={poreDomain}
							visible={showPores}
							onToggleVisibility={() => {handleToggleShowPores(!showPores)}}
							areEdgePoresHidden={areEdgePoresHidden}
							onToggleHideEdgePores={handleToggleHideEdgePores}
							onRefreshColors={() => { setPoreUniformColor(null); setPoreColorSeed(s => s + 1); }}
							onIsolatePores={handleIsolatePores}
							onUnisolatePore={handleUnisolatePore}
							isolatedPoreIds={isolatedPoreIds}
							allPoreIds={domainStore.getActiveMetadata(1)?.metadata ? Object.keys(domainStore.getActiveMetadata(1)!.metadata) : undefined}
							uniformColor={poreUniformColor}
							onSetUniformColor={setPoreUniformColor}
							opacity={poreOpacity}
							setOpacity={(value: number) => {
								setPoreOpacity(value);
								if (value === 0 && showPores) {
									setShowPores(false);
								} else if (value > 0 && !showPores) {
									setShowPores(true);
								}
							}}
							className="w-full bg-transparent shadow-none p-0"
						/>
					</BottomSheet>

					<MobileToolbar
						activeTab={activeMobileTab}
						onTabChange={handleMobileTabChange}
					/>
				</>
			)}

			<UpdateDomainModal
				isOpen={isModalOpen}
				onClose={() => setIsModalOpen(false)}
				onFormSubmit={handleFormSubmit}
				domain={activeCategory === 1 ? poreDomain :  particleDomain}
				selectedCategory={activeCategory}
				isLoading={isLoading}
			/>

			{scaffoldIdForScreenshot && screenshotCategory != null && (
				<div style={{ visibility: 'hidden', position: 'absolute', width: 512, height: 512, pointerEvents: 'none', zIndex: -1 }}>
					<ScreenshotViewer
						scaffoldId={scaffoldIdForScreenshot}
						category={screenshotCategory}
						onScreenshotReady={handleScreenshotUpload}
					/>
				</div>
			)}

			<AcknowledgementModal
				isOpen={showAcknowledgement}
				onClose={() => setShowAcknowledgement(false)}
				onConfirm={handleConfirmAcknowledgement}
			/>
		</div>
	);
};

export default observer(Visualization);