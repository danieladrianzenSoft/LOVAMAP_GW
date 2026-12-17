import React, { useEffect, useState } from 'react';
import { HexColorInput, HexColorPicker } from 'react-colorful';

interface ColorPickerProps {
	label: string;
	/** Hex, such as #E7F6E3 */
	value: string;
	onChange: (color: string) => void;
	disabled?: boolean;
}

/** Looks the same in every browser, unlike <input type="color">, and always shows the hex value. */
const ColorPicker: React.FC<ColorPickerProps> = ({ label, value, onChange, disabled = false }) => {
	const [isOpen, setIsOpen] = useState(false);

	useEffect(() => {
		if (disabled) setIsOpen(false);
	}, [disabled]);

	return (
		<div className="mt-3 text-sm text-gray-700">
			<div className="flex items-center justify-between">
				<span>{label}</span>
				<button
					type="button"
					onClick={() => setIsOpen(!isOpen)}
					disabled={disabled}
					aria-expanded={isOpen}
					aria-label={`Change color, now ${value}`}
					title="Change color"
					className="h-7 w-7 rounded border border-gray-300 disabled:cursor-not-allowed disabled:opacity-50"
					style={{ backgroundColor: value }}
				/>
			</div>
			{isOpen && (
				<div className="mt-2 space-y-2">
					<HexColorPicker color={value} onChange={onChange} style={{ width: '100%', height: 150 }} />
					<label className="flex items-center justify-between">
						<span>Hex #</span>
						<HexColorInput
							color={value}
							onChange={onChange}
							spellCheck={false}
							className="w-24 rounded border border-gray-300 bg-white px-2 py-1 text-sm uppercase focus:border-link-100 focus:outline-none"
						/>
					</label>
				</div>
			)}
		</div>
	);
};

export default ColorPicker;
