import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import ColorPicker from './color-picker';

const open = () => fireEvent.click(screen.getByRole('button', { name: /Change color/ }));

test('shows the hex value as soon as it opens', () => {
	render(<ColorPicker label="Color" value="#E7F6E3" onChange={jest.fn()} />);
	expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
	open();
	expect(screen.getByLabelText('Hex #')).toHaveValue('E7F6E3');
	open();
	expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});

test.each([['112233', '#112233'], ['#112233', '#112233']])('%s can be typed or pasted', (text, expected) => {
	const onChange = jest.fn();
	render(<ColorPicker label="Color" value="#E7F6E3" onChange={onChange} />);
	open();
	fireEvent.change(screen.getByLabelText('Hex #'), { target: { value: text } });
	expect(onChange).toHaveBeenLastCalledWith(expected);
});

test('an unfinished value changes nothing', () => {
	const onChange = jest.fn();
	render(<ColorPicker label="Color" value="#E7F6E3" onChange={onChange} />);
	open();
	fireEvent.change(screen.getByLabelText('Hex #'), { target: { value: '11' } });
	expect(onChange).not.toHaveBeenCalled();
});

test('closes when disabled', () => {
	const { rerender } = render(<ColorPicker label="Color" value="#E7F6E3" onChange={jest.fn()} />);
	open();
	rerender(<ColorPicker label="Color" value="#E7F6E3" onChange={jest.fn()} disabled />);
	expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
	expect(screen.getByRole('button')).toBeDisabled();
});
