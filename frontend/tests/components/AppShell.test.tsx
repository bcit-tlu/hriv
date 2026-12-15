import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AppShell from '../../src/components/AppShell'
import type { AppShellProps } from '../../src/components/AppShell'
import { createRef } from 'react'
import useMediaQuery from '@mui/material/useMediaQuery'

vi.mock('@mui/material/useMediaQuery', () => ({ default: vi.fn(() => false) }))
const mockUseMediaQuery = vi.mocked(useMediaQuery)

function makeProps(overrides: Partial<AppShellProps> = {}): AppShellProps {
  return {
    page: 'browse',
    onTabChange: vi.fn(),
    onHomeClick: vi.fn(),
    canEditContent: true,
    canManageUsers: true,
    canViewPeople: true,
    collectionsEnabled: true,
    currentUser: {
      name: 'Test User',
      email: 'test@example.com',
      role: 'admin',
      program_names: [],
      group_names: [],
    },
    bannerSlot: undefined,
    profileOpen: false,
    setProfileOpen: vi.fn(),
    avatarRef: createRef<HTMLButtonElement>(),
    openEditProfile: vi.fn(),
    logout: vi.fn(),
    onOpenCategories: vi.fn(),
    onOpenPrograms: vi.fn(),
    onOpenGroups: vi.fn(),
    onSearchOpen: vi.fn(),
    mode: 'light',
    frontendVersion: null,
    backendVersion: null,
    backupVersion: null,
    onReportIssue: vi.fn(),
    children: <div data-testid="main-content">Page content</div>,
    ...overrides,
  }
}

describe('AppShell', () => {
  it.each([false, true])('offers staff only Collections under Manage (compact=%s)', (compact) => {
    mockUseMediaQuery.mockReturnValue(compact)
    const props = makeProps({
      collectionHomesEnabled: true,
      canEditContent: false,
      canManageUsers: false,
      onOpenInventory: vi.fn(),
    })
    props.currentUser.role = 'staff'
    render(<AppShell {...props} />)
    fireEvent.click(
      compact
        ? screen.getByRole('button', { name: 'Open navigation menu' })
        : screen.getByRole('tab', { name: 'Manage' }),
    )
    for (const name of ['Categories', 'Groups', 'Programs', 'Measurement review', 'Images']) {
      expect(screen.queryByRole('menuitem', { name })).not.toBeInTheDocument()
    }
    fireEvent.click(screen.getByRole('menuitem', { name: 'Collections' }))
    expect(props.onOpenInventory).toHaveBeenCalledOnce()
    mockUseMediaQuery.mockReturnValue(false)
  })

  it('labels the app-bar gallery separately from the inventory', () => {
    const props = makeProps({
      collectionHomesEnabled: true,
      personalCollections: true,
      onOpenInventory: vi.fn(),
    })
    render(<AppShell {...props} />)
    fireEvent.click(screen.getByRole('button', { name: 'Personal Collections' }))
    expect(props.onTabChange).toHaveBeenCalledWith('collections')
    expect(props.onOpenInventory).not.toHaveBeenCalled()
  })

  it('does not expose the inventory to students', () => {
    const props = makeProps({
      collectionHomesEnabled: true,
      canEditContent: false,
      canViewPeople: false,
      canManageUsers: false,
      onOpenInventory: vi.fn(),
    })
    props.currentUser.role = 'student'
    render(<AppShell {...props} />)
    expect(screen.queryByRole('tab', { name: 'Manage' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Collections' })).toBeInTheDocument()
  })
  it('opens the Boards popover from the AppBar except on the Boards page', () => {
    const onBoardsMenu = vi.fn()
    const props = makeProps({ markersEnabled: true, onBoardsMenu })
    const { rerender } = render(<AppShell {...props} />)
    const button = screen.getByRole('button', { name: 'Boards & Markers' })
    expect(button).toHaveAttribute('aria-haspopup', 'dialog')
    fireEvent.click(button)
    expect(onBoardsMenu).toHaveBeenCalledWith(button)
    expect(props.onTabChange).not.toHaveBeenCalled()
    rerender(<AppShell {...props} page="boards" />)
    fireEvent.click(screen.getByRole('button', { name: 'Boards & Markers' }))
    expect(props.onTabChange).toHaveBeenCalledWith('boards')
    expect(onBoardsMenu).toHaveBeenCalledOnce()
  })
  it('gates the Boards utility button without adding a navigation tab', () => {
    const props = makeProps({
      page: 'boards',
      canEditContent: false,
      canManageUsers: false,
      canViewPeople: false,
      markersEnabled: true,
    })
    props.currentUser = { ...props.currentUser, role: 'student' }
    const { rerender } = render(<AppShell {...props} />)
    expect(screen.getAllByRole('tab')).toHaveLength(2)
    expect(screen.queryAllByRole('tab', { selected: true })).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Boards & Markers' }))
    expect(props.onTabChange).toHaveBeenCalledWith('boards')
    rerender(<AppShell {...props} markersEnabled={false} />)
    expect(screen.queryByRole('button', { name: 'Boards & Markers' })).not.toBeInTheDocument()
  })
  describe('collection homes (#2102)', () => {
    it('replaces the Collections tab with a Collections app-bar icon', () => {
      const props = makeProps({ collectionHomesEnabled: true })
      render(<AppShell {...props} />)
      expect(screen.queryByRole('tab', { name: 'Collections' })).not.toBeInTheDocument()
      const icon = screen.getByRole('button', { name: 'Collections' })
      fireEvent.click(icon)
      expect(props.onTabChange).toHaveBeenCalledWith('collections')
    })

    it('sits the Collections icon immediately right of Search', () => {
      render(<AppShell {...makeProps({ collectionHomesEnabled: true, markersEnabled: true })} />)
      const search = screen.getByRole('button', { name: 'Search' })
      const mine = screen.getByRole('button', { name: 'Collections' })
      const boards = screen.getByRole('button', { name: 'Boards & Markers' })
      expect(search.compareDocumentPosition(mine) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(mine.compareDocumentPosition(boards) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it('keeps the tab and no icon when the flag is off', () => {
      render(<AppShell {...makeProps()} />)
      expect(screen.getByRole('tab', { name: 'Collections' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Collections' })).not.toBeInTheDocument()
    })

    it('selects no tab while on the Collections page', () => {
      render(<AppShell {...makeProps({ page: 'collections', collectionHomesEnabled: true })} />)
      expect(screen.queryAllByRole('tab', { selected: true })).toHaveLength(0)
    })

    it('hides the icon when collections are disabled entirely', () => {
      render(
        <AppShell {...makeProps({ collectionsEnabled: false, collectionHomesEnabled: true })} />,
      )
      expect(screen.queryByRole('button', { name: 'Collections' })).not.toBeInTheDocument()
    })
  })
  describe('password menu', () => {
    it.each([
      [true, false, true],
      [true, true, false],
      [false, false, false],
      [false, true, false],
    ])(
      'shows change password only for local, unlinked credentials',
      (hasPassword, oidcLinked, visible) => {
        const props = makeProps({ profileOpen: true, onChangePassword: vi.fn() })
        props.currentUser = {
          ...props.currentUser,
          has_local_password: hasPassword,
          oidc_linked: oidcLinked,
        }
        render(<AppShell {...props} />)
        const item = screen.queryByRole('menuitem', { name: 'Change password' })
        expect(Boolean(item)).toBe(visible)
        expect(screen.getByRole('menuitem', { name: 'Update' })).toBeInTheDocument()
        if (item) {
          fireEvent.click(item)
          expect(props.onChangePassword).toHaveBeenCalledOnce()
          expect(props.setProfileOpen).toHaveBeenCalledWith(false)
        }
      },
    )
  })
  describe('rendering', () => {
    it('renders toolbar with HRIV title', () => {
      render(<AppShell {...makeProps()} />)
      expect(screen.getByRole('heading', { name: 'HRIV' })).toBeInTheDocument()
    })

    it('renders children', () => {
      render(<AppShell {...makeProps()} />)
      expect(screen.getByTestId('main-content')).toBeInTheDocument()
    })

    it('renders the notification slot when provided', () => {
      render(
        <AppShell
          {...makeProps({
            notificationSlot: <button type="button">Notifications</button>,
          })}
        />,
      )
      expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument()
    })

    it('renders the banner slot above the content', () => {
      render(<AppShell {...makeProps({ bannerSlot: <div>Maintenance tonight</div> })} />)
      expect(
        screen.getByText('Maintenance tonight').closest('[data-testid="announcement-banner"]'),
      ).not.toBeNull()
    })

    it('does not render the banner row when the slot is empty', () => {
      render(<AppShell {...makeProps({ bannerSlot: undefined })} />)
      expect(screen.queryByTestId('announcement-banner')).not.toBeInTheDocument()
    })

    it('renders footer with Send Feedback link', () => {
      render(<AppShell {...makeProps()} />)
      expect(screen.getByText('Send Feedback')).toBeInTheDocument()
    })

    it('sticks the footer dock to the viewport bottom only when requested', () => {
      const { rerender } = render(<AppShell {...makeProps()} />)
      expect(screen.getByTestId('footer-dock')).not.toHaveStyle({ position: 'sticky' })

      rerender(<AppShell {...makeProps({ stickyFooter: true })} />)
      expect(screen.getByTestId('footer-dock')).toHaveStyle({ position: 'sticky', bottom: '0px' })
    })

    it('renders the footer dock slot directly above the footer', () => {
      render(
        <AppShell {...makeProps({ footerDockSlot: <div data-testid="docked">Docked</div> })} />,
      )

      const dock = screen.getByTestId('footer-dock')
      const docked = screen.getByTestId('docked')
      const footer = screen.getByRole('contentinfo')
      expect(dock).toContainElement(docked)
      expect(dock).toContainElement(footer)
      expect(docked.nextElementSibling).toBe(footer)
    })

    it('renders version info in footer for admin users', () => {
      render(
        <AppShell
          {...makeProps({
            canManageUsers: true,
            frontendVersion: '1.2.3',
            backendVersion: '4.5.6',
            backupVersion: '7.8.9',
          })}
        />,
      )
      expect(screen.getByText('1.2.3')).toBeInTheDocument()
      expect(screen.getByText('4.5.6')).toBeInTheDocument()
      expect(screen.getByText('7.8.9')).toBeInTheDocument()
    })

    it('does not render version info for non-admin users', () => {
      render(
        <AppShell
          {...makeProps({
            canManageUsers: false,
            frontendVersion: '1.2.3',
          })}
        />,
      )
      expect(screen.queryByText('1.2.3')).not.toBeInTheDocument()
    })
  })

  describe('tabs', () => {
    it('renders Home tab always', () => {
      render(
        <AppShell
          {...makeProps({
            canEditContent: false,
            canManageUsers: false,
            canViewPeople: false,
          })}
        />,
      )
      expect(screen.getByRole('tab', { name: 'Home' })).toBeInTheDocument()
    })

    it('renders the Collections tab for every role (#1414)', () => {
      const roles = [
        { canEditContent: true, canManageUsers: true, canViewPeople: true },
        { canEditContent: true, canManageUsers: false, canViewPeople: false },
        { canEditContent: false, canManageUsers: false, canViewPeople: true },
        { canEditContent: false, canManageUsers: false, canViewPeople: false },
      ]
      for (const caps of roles) {
        const { unmount } = render(<AppShell {...makeProps({ ...caps })} />)
        expect(screen.getByRole('tab', { name: 'Collections' })).toBeInTheDocument()
        unmount()
      }
    })

    it('navigates directly to the unified Collections page (#1629)', async () => {
      const user = userEvent.setup()
      const onTabChange = vi.fn()
      render(<AppShell {...makeProps({ onTabChange })} />)

      await user.click(screen.getByRole('tab', { name: 'Collections' }))
      expect(onTabChange).toHaveBeenCalledWith('collections')
      // The Sequence/Synchronized sub-menu is gone — type is a filter chip.
      expect(screen.queryByRole('menuitem', { name: 'Sequence' })).not.toBeInTheDocument()
      expect(screen.queryByRole('menuitem', { name: 'Synchronized' })).not.toBeInTheDocument()
    })

    it('re-clicking the Collections tab while on the page resets to the list', async () => {
      // On a collection detail the tab is already selected, so Tabs onChange
      // cannot fire — the Tab's onClick must forward the re-click itself.
      const user = userEvent.setup()
      const onTabChange = vi.fn()
      render(<AppShell {...makeProps({ page: 'collections', onTabChange })} />)

      await user.click(screen.getByRole('tab', { name: 'Collections' }))
      expect(onTabChange).toHaveBeenCalledWith('collections')
    })

    it('hides the Collections tab when the deployment flag is off', () => {
      render(<AppShell {...makeProps({ collectionsEnabled: false })} />)
      expect(screen.getByRole('tab', { name: 'Home' })).toBeInTheDocument()
      expect(screen.queryByRole('tab', { name: 'Collections' })).not.toBeInTheDocument()
    })

    it('marks the Collections tab selected on the collections page', () => {
      render(<AppShell {...makeProps({ page: 'collections' })} />)
      expect(screen.getByRole('tab', { name: 'Collections' })).toHaveAttribute(
        'aria-selected',
        'true',
      )
    })

    it('marks the root when filling the viewport', () => {
      render(<AppShell {...makeProps({ fillViewport: true })} />)
      expect(document.querySelector('[data-fill-viewport="true"]')).toBeInTheDocument()
    })

    it('renders Images and Manage tabs when canEditContent', () => {
      render(<AppShell {...makeProps({ canEditContent: true })} />)
      expect(screen.getByRole('tab', { name: 'Images' })).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: 'Manage' })).toBeInTheDocument()
    })

    it('hides Images and Manage tabs for students (neither capability)', () => {
      render(<AppShell {...makeProps({ canEditContent: false, canViewPeople: false })} />)
      expect(screen.queryByRole('tab', { name: 'Images' })).not.toBeInTheDocument()
      expect(screen.queryByRole('tab', { name: 'Manage' })).not.toBeInTheDocument()
    })

    it('hides the Manage tab for staff now the collections table lives on Collections', () => {
      render(<AppShell {...makeProps({ canEditContent: false, canViewPeople: true })} />)
      expect(screen.queryByRole('tab', { name: 'Images' })).not.toBeInTheDocument()
      expect(screen.queryByRole('tab', { name: 'Manage' })).not.toBeInTheDocument()
    })

    it('hides the Manage tab for staff when the collections flag is off', () => {
      render(
        <AppShell
          {...makeProps({ canEditContent: false, canViewPeople: true, collectionsEnabled: false })}
        />,
      )
      expect(screen.queryByRole('tab', { name: 'Manage' })).not.toBeInTheDocument()
    })

    it('renders People and Admin tabs when canManageUsers', () => {
      render(<AppShell {...makeProps({ canManageUsers: true, canViewPeople: true })} />)
      expect(screen.getByRole('tab', { name: 'People' })).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: 'Admin' })).toBeInTheDocument()
    })

    it('hides People and Admin tabs when neither capability is granted', () => {
      render(<AppShell {...makeProps({ canManageUsers: false, canViewPeople: false })} />)
      expect(screen.queryByRole('tab', { name: 'People' })).not.toBeInTheDocument()
      expect(screen.queryByRole('tab', { name: 'Admin' })).not.toBeInTheDocument()
    })

    it('renders People but not Admin for staff (canViewPeople only)', () => {
      render(
        <AppShell
          {...makeProps({
            canEditContent: false,
            canManageUsers: false,
            canViewPeople: true,
          })}
        />,
      )
      expect(screen.getByRole('tab', { name: 'People' })).toBeInTheDocument()
      expect(screen.queryByRole('tab', { name: 'Admin' })).not.toBeInTheDocument()
      expect(screen.queryByRole('tab', { name: 'Images' })).not.toBeInTheDocument()
      // Every Manage item is admin/instructor-gated, so staff get no Manage tab.
      expect(screen.queryByRole('tab', { name: 'Manage' })).not.toBeInTheDocument()
      expect(screen.queryByRole('menuitem', { name: 'Groups' })).not.toBeInTheDocument()
      expect(screen.queryByRole('menuitem', { name: 'Announcement' })).not.toBeInTheDocument()
    })

    it('calls onHomeClick when Home tab is clicked while already on browse', () => {
      const props = makeProps({ page: 'browse' })
      render(<AppShell {...props} />)
      fireEvent.click(screen.getByRole('tab', { name: 'Home' }))
      expect(props.onHomeClick).toHaveBeenCalled()
    })

    it('does not call onHomeClick when Home tab is clicked from another page', () => {
      const props = makeProps({ page: 'manage' })
      render(<AppShell {...props} />)
      fireEvent.click(screen.getByRole('tab', { name: 'Home' }))
      expect(props.onHomeClick).not.toHaveBeenCalled()
    })

    it("calls onTabChange with 'manage' when Images tab is clicked", () => {
      const props = makeProps({ page: 'browse' })
      render(<AppShell {...props} />)
      fireEvent.click(screen.getByRole('tab', { name: 'Images' }))
      expect(props.onTabChange).toHaveBeenCalledWith('manage')
    })

    it("calls onTabChange with 'people' when People tab is clicked", () => {
      const props = makeProps({ page: 'browse' })
      render(<AppShell {...props} />)
      fireEvent.click(screen.getByRole('tab', { name: 'People' }))
      expect(props.onTabChange).toHaveBeenCalledWith('people')
    })

    it("calls onTabChange with 'admin' when Admin tab is clicked", () => {
      const props = makeProps({ page: 'browse' })
      render(<AppShell {...props} />)
      fireEvent.click(screen.getByRole('tab', { name: 'Admin' }))
      expect(props.onTabChange).toHaveBeenCalledWith('admin')
    })
  })

  describe('manage menu', () => {
    it('opens manage menu when Manage tab is clicked', () => {
      render(<AppShell {...makeProps()} />)
      fireEvent.click(screen.getByRole('tab', { name: 'Manage' }))
      expect(screen.getByRole('menuitem', { name: 'Categories' })).toBeInTheDocument()
      expect(screen.getByRole('menuitem', { name: 'Programs' })).toBeInTheDocument()
    })

    it('hides Programs menu item for non-admin editors', () => {
      render(
        <AppShell
          {...makeProps({
            canEditContent: true,
            canManageUsers: false,
            canViewPeople: false,
          })}
        />,
      )
      fireEvent.click(screen.getByRole('tab', { name: 'Manage' }))
      expect(screen.getByRole('menuitem', { name: 'Categories' })).toBeInTheDocument()
      expect(screen.queryByRole('menuitem', { name: 'Programs' })).not.toBeInTheDocument()
    })

    it('calls onOpenCategories when Categories menu item is clicked', () => {
      const props = makeProps()
      render(<AppShell {...props} />)
      fireEvent.click(screen.getByRole('tab', { name: 'Manage' }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Categories' }))
      expect(props.onOpenCategories).toHaveBeenCalled()
    })

    it('calls onOpenPrograms when Programs menu item is clicked', () => {
      const props = makeProps()
      render(<AppShell {...props} />)
      fireEvent.click(screen.getByRole('tab', { name: 'Manage' }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Programs' }))
      expect(props.onOpenPrograms).toHaveBeenCalled()
    })

    it('shows Groups menu item for non-admin editors (instructors)', () => {
      render(
        <AppShell
          {...makeProps({
            canEditContent: true,
            canManageUsers: false,
            canViewPeople: false,
          })}
        />,
      )
      fireEvent.click(screen.getByRole('tab', { name: 'Manage' }))
      expect(screen.getByRole('menuitem', { name: 'Groups' })).toBeInTheDocument()
    })

    it('calls onOpenGroups when Groups menu item is clicked', () => {
      const props = makeProps()
      render(<AppShell {...props} />)
      fireEvent.click(screen.getByRole('tab', { name: 'Manage' }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Groups' }))
      expect(props.onOpenGroups).toHaveBeenCalled()
    })
  })

  describe('toolbar actions', () => {
    it('calls onSearchOpen when search button is clicked', () => {
      const props = makeProps()
      render(<AppShell {...props} />)
      fireEvent.click(screen.getByLabelText('Search'))
      expect(props.onSearchOpen).toHaveBeenCalled()
    })

    it('renders user avatar with initials', () => {
      render(
        <AppShell
          {...makeProps({
            currentUser: {
              name: 'Jane Doe',
              email: 'j@t.com',
              role: 'admin',
              program_names: [],
              group_names: [],
            },
          })}
        />,
      )
      expect(screen.getByText('JD')).toBeInTheDocument()
    })

    it('calls onReportIssue when Send Feedback link is clicked', () => {
      const props = makeProps()
      render(<AppShell {...props} />)
      fireEvent.click(screen.getByText('Send Feedback'))
      expect(props.onReportIssue).toHaveBeenCalled()
    })
  })

  describe('profile popover', () => {
    it('has no theme toggle button in the app bar', () => {
      render(<AppShell {...makeProps({ profileOpen: false })} />)
      expect(screen.queryByRole('button', { name: 'Toggle theme' })).not.toBeInTheDocument()
    })

    it('shows a Preferences item at the top of the profile menu', () => {
      render(<AppShell {...makeProps({ profileOpen: true })} />)
      expect(screen.getByRole('menuitem', { name: 'Preferences' })).toBeInTheDocument()
    })

    it('opens the Preferences dialog from the profile menu', () => {
      render(<AppShell {...makeProps({ profileOpen: true })} />)
      fireEvent.click(screen.getByRole('menuitem', { name: 'Preferences' }))
      expect(screen.getByRole('dialog', { name: 'Preferences' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Light theme' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Dark theme' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'System theme' })).toBeInTheDocument()
    })

    it('closes the popover when the Preferences dialog closes', () => {
      const props = makeProps({ profileOpen: true })
      render(<AppShell {...props} />)
      fireEvent.click(screen.getByRole('menuitem', { name: 'Preferences' }))
      fireEvent.click(screen.getByRole('button', { name: 'Close' }))
      expect(props.setProfileOpen).toHaveBeenCalledWith(false)
    })

    it('shows user info when profileOpen is true', () => {
      const ref = createRef<HTMLButtonElement>()
      render(
        <AppShell
          {...makeProps({
            profileOpen: true,
            avatarRef: ref,
            currentUser: {
              name: 'Test User',
              email: 'test@example.com',
              role: 'admin',
              program_names: ['CS', 'Math'],
              group_names: [],
            },
          })}
        />,
      )
      expect(screen.getByText('test@example.com')).toBeInTheDocument()
      expect(screen.getByText('CS')).toBeInTheDocument()
      expect(screen.getByText('Math')).toBeInTheDocument()
    })

    it("shows the caller's group chips in the profile popover", () => {
      render(
        <AppShell
          {...makeProps({
            profileOpen: true,
            currentUser: {
              name: 'Stu Dent',
              email: 'stu@example.com',
              role: 'student',
              program_names: [],
              group_names: ['Field Studies', 'Capstone'],
            },
          })}
        />,
      )
      expect(screen.getByText('Field Studies')).toBeInTheDocument()
      expect(screen.getByText('Capstone')).toBeInTheDocument()
    })

    it('caps the profile popover width so chips wrap vertically', () => {
      render(
        <AppShell
          {...makeProps({
            profileOpen: true,
            currentUser: {
              name: 'Stu Dent',
              email: 'stu@example.com',
              role: 'student',
              program_names: ['Program A', 'Program B', 'Program C'],
              group_names: ['Group A', 'Group B', 'Group C'],
            },
          })}
        />,
      )

      expect(screen.getByText('stu@example.com').closest('[data-testid="user-card"]')).toHaveStyle({
        maxWidth: '280px',
      })
    })

    it('shows Update link when canManageUsers', () => {
      render(<AppShell {...makeProps({ profileOpen: true, canManageUsers: true })} />)
      expect(screen.getByText('Update')).toBeInTheDocument()
    })

    it('hides Update link when not canManageUsers', () => {
      render(<AppShell {...makeProps({ profileOpen: true, canManageUsers: false })} />)
      expect(screen.queryByText('Update')).not.toBeInTheDocument()
    })

    it('calls openEditProfile when Update is clicked', () => {
      const props = makeProps({ profileOpen: true })
      render(<AppShell {...props} />)
      fireEvent.click(screen.getByText('Update'))
      expect(props.openEditProfile).toHaveBeenCalled()
    })

    it('calls logout and closes popover when Logout is clicked', () => {
      const props = makeProps({ profileOpen: true })
      render(<AppShell {...props} />)
      fireEvent.click(screen.getByText('Logout'))
      expect(props.setProfileOpen).toHaveBeenCalledWith(false)
      expect(props.logout).toHaveBeenCalled()
    })
  })

  describe('compact viewport navigation', () => {
    beforeEach(() => {
      mockUseMediaQuery.mockReturnValue(true)
    })
    afterEach(() => {
      // Clear call history as well as the implementation, then restore the
      // file-wide default so later suites start from a desktop viewport.
      mockUseMediaQuery.mockReset()
      mockUseMediaQuery.mockReturnValue(false)
    })

    it('collapses the nav tabs into a hamburger menu', () => {
      render(<AppShell {...makeProps()} />)
      expect(screen.getByRole('button', { name: 'Open navigation menu' })).toBeInTheDocument()
      expect(screen.queryByRole('tab', { name: 'Images' })).not.toBeInTheDocument()
      expect(screen.queryByRole('tab', { name: 'Admin' })).not.toBeInTheDocument()
    })

    it('exposes every destination, with Manage flattened, in the menu', () => {
      render(<AppShell {...makeProps()} />)
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }))
      // "Collections" appears once: the unified page (#1629) also hosts the
      // all-collections table.
      expect(screen.getAllByRole('menuitem', { name: 'Collections' })).toHaveLength(1)
      for (const name of [
        'Home',
        'Images',
        'Categories',
        'Programs',
        'Groups',
        'People',
        'Admin',
      ]) {
        expect(screen.getByRole('menuitem', { name })).toBeInTheDocument()
      }
    })

    it('exposes Home and People but not Admin for staff in the menu', () => {
      render(
        <AppShell
          {...makeProps({
            canEditContent: false,
            canManageUsers: false,
            canViewPeople: true,
          })}
        />,
      )
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }))
      expect(screen.getByRole('menuitem', { name: 'Home' })).toBeInTheDocument()
      expect(screen.getByRole('menuitem', { name: 'People' })).toBeInTheDocument()
      expect(screen.queryByRole('menuitem', { name: 'Admin' })).not.toBeInTheDocument()
      expect(screen.queryByRole('menuitem', { name: 'Categories' })).not.toBeInTheDocument()
    })

    it('renders the Manage section heading as a distinct uppercased label', () => {
      render(<AppShell {...makeProps()} />)
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }))
      const heading = screen.getByText('Manage')
      expect(heading).toBeInTheDocument()
      // Not a clickable menu item — it's a section label.
      expect(heading).not.toHaveAttribute('role', 'menuitem')
      expect(heading).toHaveStyle({ textTransform: 'uppercase' })
    })

    it('navigates and opens dialogs from the collapsed menu', async () => {
      const onTabChange = vi.fn()
      const onOpenCategories = vi.fn()
      render(<AppShell {...makeProps({ onTabChange, onOpenCategories })} />)

      fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Admin' }))
      expect(onTabChange).toHaveBeenCalledWith('admin')

      fireEvent.click(await screen.findByRole('button', { name: 'Open navigation menu' }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Categories' }))
      expect(onOpenCategories).toHaveBeenCalled()
    })

    it('still has no theme toggle button in the app bar when collapsed', () => {
      render(<AppShell {...makeProps({ profileOpen: false })} />)
      expect(screen.queryByRole('button', { name: 'Toggle theme' })).not.toBeInTheDocument()
    })

    it('shows the Preferences item in the profile menu on compact viewports', () => {
      render(<AppShell {...makeProps({ profileOpen: true })} />)
      expect(screen.getByRole('menuitem', { name: 'Preferences' })).toBeInTheDocument()
    })

    it('keeps the role and program/group pills in the profile menu', () => {
      render(
        <AppShell
          {...makeProps({
            profileOpen: true,
            currentUser: {
              name: 'Haruki Tanaka',
              email: 'admin@example.ca',
              role: 'admin',
              program_names: ['Administration'],
              group_names: [],
            },
          })}
        />,
      )
      expect(screen.getByText('admin@example.ca')).toBeInTheDocument()
      expect(screen.getByText('admin')).toBeInTheDocument()
      expect(screen.getByText('Administration')).toBeInTheDocument()
    })

    it('keeps the Home and Collections tabs inline for students instead of collapsing', () => {
      render(
        <AppShell
          {...makeProps({
            canEditContent: false,
            canManageUsers: false,
            canViewPeople: false,
          })}
        />,
      )
      expect(screen.queryByRole('button', { name: 'Open navigation menu' })).not.toBeInTheDocument()
      expect(screen.getByRole('tab', { name: 'Home' })).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: 'Collections' })).toBeInTheDocument()
    })

    it('omits Collections from the collapsed menu when the deployment flag is off', () => {
      render(<AppShell {...makeProps({ collectionsEnabled: false })} />)
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }))
      expect(screen.getByRole('menuitem', { name: 'Home' })).toBeInTheDocument()
      expect(screen.queryByRole('menuitem', { name: 'Collections' })).not.toBeInTheDocument()
    })

    it('navigates to the Collections page from the collapsed menu', () => {
      const onTabChange = vi.fn()
      render(<AppShell {...makeProps({ onTabChange })} />)
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }))
      // The primary-section Collections row precedes the Manage-section one.
      fireEvent.click(screen.getAllByRole('menuitem', { name: 'Collections' })[0])
      expect(onTabChange).toHaveBeenCalledWith('collections')
    })

    it('closes the drawer when the close button is clicked', async () => {
      render(<AppShell {...makeProps()} />)
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }))
      expect(screen.getByRole('menuitem', { name: 'Home' })).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Close navigation menu' }))

      expect(await screen.findByRole('button', { name: 'Open navigation menu' })).toHaveAttribute(
        'aria-expanded',
        'false',
      )
      expect(screen.queryByRole('menuitem', { name: 'Home' })).not.toBeInTheDocument()
    })

    it('does not reopen the drawer after a compact → desktop → compact resize', () => {
      const { rerender } = render(<AppShell {...makeProps()} />)
      // Open the drawer on the compact viewport.
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }))
      expect(screen.getByRole('menuitem', { name: 'Home' })).toBeInTheDocument()

      // Resize up to desktop (drawer unmounts) and back down to compact.
      mockUseMediaQuery.mockReturnValue(false)
      rerender(<AppShell {...makeProps()} />)
      mockUseMediaQuery.mockReturnValue(true)
      rerender(<AppShell {...makeProps()} />)

      // The drawer must stay closed — no auto-reopen.
      expect(screen.getByRole('button', { name: 'Open navigation menu' })).toHaveAttribute(
        'aria-expanded',
        'false',
      )
      expect(screen.queryByRole('menuitem', { name: 'Home' })).not.toBeInTheDocument()
    })
  })

  describe('viewport transitions', () => {
    afterEach(() => {
      mockUseMediaQuery.mockReset()
      mockUseMediaQuery.mockReturnValue(false)
    })

    it('closes the Manage dropdown after a desktop → compact → desktop resize', () => {
      mockUseMediaQuery.mockReturnValue(false) // desktop: inline tabs
      const { rerender } = render(<AppShell {...makeProps()} />)
      fireEvent.click(screen.getByRole('tab', { name: 'Manage' }))
      expect(screen.getByRole('menuitem', { name: 'Categories' })).toBeInTheDocument()

      // Resize into compact (tab + dropdown unmount) and back to desktop.
      mockUseMediaQuery.mockReturnValue(true)
      rerender(<AppShell {...makeProps()} />)
      mockUseMediaQuery.mockReturnValue(false)
      rerender(<AppShell {...makeProps()} />)

      // The dropdown must not reopen against the unmounted tab.
      expect(screen.queryByRole('menuitem', { name: 'Categories' })).not.toBeInTheDocument()
    })
  })
})
