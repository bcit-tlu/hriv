import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import MarkerPlaybackBar from '../../src/components/MarkerPlaybackBar'

const actions = () => ({
  onFirst: vi.fn(),
  onPrev: vi.fn(),
  onPlayPause: vi.fn(),
  onNext: vi.fn(),
})

describe('MarkerPlaybackBar', () => {
  it('renders the unstarted state with a — / N counter', () => {
    render(
      <MarkerPlaybackBar
        count={3}
        index={null}
        title={null}
        playing={false}
        settled={false}
        {...actions()}
      />,
    )
    expect(screen.getByRole('toolbar', { name: 'Marker Playback' })).toBeInTheDocument()
    expect(screen.getByText('— / 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous marker' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Next marker' })).toBeEnabled()
  })

  it('shows the step counter and Board title at a stop', () => {
    render(
      <MarkerPlaybackBar
        count={4}
        index={1}
        title="Lecture pins"
        source="instructor"
        playing={true}
        settled={true}
        {...actions()}
      />,
    )
    expect(screen.getByText('Lecture pins')).toBeInTheDocument()
    expect(screen.getByText('· 2 / 4')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pause' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('sweeps the spark-line only while playing and settled', () => {
    const { rerender } = render(
      <MarkerPlaybackBar
        count={2}
        index={0}
        title="B"
        playing={false}
        settled={true}
        {...actions()}
      />,
    )
    expect(document.querySelector('[data-testid="playback-dwell"]')).toBeNull()
    rerender(
      <MarkerPlaybackBar
        count={2}
        index={0}
        title="B"
        playing={true}
        settled={false}
        {...actions()}
      />,
    )
    expect(document.querySelector('[data-testid="playback-dwell"]')).toBeNull()
    rerender(
      <MarkerPlaybackBar
        count={2}
        index={0}
        title="B"
        playing={true}
        settled={true}
        {...actions()}
      />,
    )
    expect(document.querySelector('[data-testid="playback-dwell"]')).not.toBeNull()
  })

  it('disables Skip and Previous at the first stop and Next at the last', () => {
    const { rerender } = render(
      <MarkerPlaybackBar
        count={3}
        index={0}
        title="B"
        playing={false}
        settled={false}
        {...actions()}
      />,
    )
    expect(screen.getByRole('button', { name: 'Previous marker' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Skip to first' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Next marker' })).toBeEnabled()
    rerender(
      <MarkerPlaybackBar
        count={3}
        index={2}
        title="B"
        playing={false}
        settled={true}
        {...actions()}
      />,
    )
    expect(screen.getByRole('button', { name: 'Next marker' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Previous marker' })).toBeEnabled()
  })

  it('disables every control when the queue is empty', () => {
    render(
      <MarkerPlaybackBar
        count={0}
        index={null}
        title={null}
        playing={false}
        settled={false}
        {...actions()}
      />,
    )
    for (const name of ['Skip to first', 'Previous marker', 'Play', 'Next marker'])
      expect(screen.getByRole('button', { name })).toBeDisabled()
    expect(screen.getByText('— / 0')).toBeInTheDocument()
  })

  it('fires the four control callbacks', () => {
    const a = actions()
    render(
      <MarkerPlaybackBar count={3} index={1} title="B" playing={false} settled={false} {...a} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Skip to first' }))
    fireEvent.click(screen.getByRole('button', { name: 'Previous marker' }))
    fireEvent.click(screen.getByRole('button', { name: 'Play' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next marker' }))
    expect(a.onFirst).toHaveBeenCalledTimes(1)
    expect(a.onPrev).toHaveBeenCalledTimes(1)
    expect(a.onPlayPause).toHaveBeenCalledTimes(1)
    expect(a.onNext).toHaveBeenCalledTimes(1)
  })

  it('renders the readout at body1 and mirrors the toolbar fade', () => {
    const { rerender } = render(
      <MarkerPlaybackBar
        count={2}
        index={0}
        title="Lecture pins"
        source="mine"
        playing={false}
        settled={false}
        opacity={0.4}
        {...actions()}
      />,
    )
    const toolbar = screen.getByRole('toolbar', { name: 'Marker Playback' })
    expect(toolbar).toHaveStyle('opacity: 0.4')
    expect(screen.getByText('Lecture pins')).toHaveClass('MuiTypography-body1')
    expect(screen.getByText('· 1 / 2')).toHaveClass('MuiTypography-body1')
    rerender(
      <MarkerPlaybackBar
        count={2}
        index={0}
        title="Lecture pins"
        playing={false}
        settled={false}
        opacity={0}
        {...actions()}
      />,
    )
    expect(toolbar).toHaveStyle('pointer-events: none')
  })

  it('renders no pin icon without a provenance source', () => {
    render(
      <MarkerPlaybackBar
        count={1}
        index={0}
        title="Other"
        playing={false}
        settled={false}
        {...actions()}
      />,
    )
    expect(document.querySelector('[data-testid="RoomIcon"]')).toBeNull()
  })
})
