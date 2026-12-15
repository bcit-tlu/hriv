import { CollectionDomainsContext } from '../useFeatures'
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from 'react'
import AppBar from '@mui/material/AppBar'
import Avatar from '@mui/material/Avatar'
import Box from '@mui/material/Box'
import Container from '@mui/material/Container'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Chip from '@mui/material/Chip'
import Drawer from '@mui/material/Drawer'
import IconButton from '@mui/material/IconButton'
import ListItemIcon from '@mui/material/ListItemIcon'
import ListItemText from '@mui/material/ListItemText'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import MenuList from '@mui/material/MenuList'
import Popover from '@mui/material/Popover'
import Tab from '@mui/material/Tab'
import Tabs from '@mui/material/Tabs'
import Toolbar from '@mui/material/Toolbar'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import Divider from '@mui/material/Divider'
import ListSubheader from '@mui/material/ListSubheader'
import useMediaQuery from '@mui/material/useMediaQuery'
import { useTheme } from '@mui/material/styles'
import MenuIcon from '@mui/icons-material/Menu'
import SearchIcon from '@mui/icons-material/Search'
import SpaceDashboardOutlined from '@mui/icons-material/SpaceDashboardOutlined'
import CloseIcon from '@mui/icons-material/Close'
import HomeIcon from '@mui/icons-material/Home'
import PhotoLibraryIcon from '@mui/icons-material/PhotoLibrary'
import CollectionsIcon from '@mui/icons-material/Collections'
import FolderIcon from '@mui/icons-material/Folder'
import SchoolIcon from '@mui/icons-material/School'
import GroupsIcon from '@mui/icons-material/Groups'
import PeopleIcon from '@mui/icons-material/People'
import AdminPanelSettingsIcon from '@mui/icons-material/AdminPanelSettings'
import ManageAccountsIcon from '@mui/icons-material/ManageAccounts'
import StraightenIcon from '@mui/icons-material/Straighten'
import LogoutIcon from '@mui/icons-material/Logout'
import LockIcon from '@mui/icons-material/Lock'
import TuneIcon from '@mui/icons-material/Tune'
import PreferencesDialog from './PreferencesDialog'
import FooterBar from './FooterBar'
import type { Role } from '../types'
import { getNavigationItems, INVENTORY_PAGE, type NavigationIcon } from '../navigation'
import {
  appBarAvatarSx,
  appBarClusterGap,
  appBarIconButtonSx,
  getGroupChipColors,
  getSurfaceVariant,
} from '../theme'
import UserName from './UserName'

export type Page =
  | 'browse'
  | 'boards'
  | 'collections'
  | 'manage'
  | 'measurement'
  | 'people'
  | 'admin'
  | 'guide'
  | 'announcements'

export interface AppShellProps {
  page: Page
  /** Let a viewer page fill the viewport while retaining min-content sizing. */
  fillViewport?: boolean
  onTabChange: (page: Page) => void
  onHomeClick: () => void
  canEditContent: boolean
  canManageUsers: boolean
  canViewPeople: boolean
  /** Deployment flag (`GET /api/features`); hides the Collections tab when off. */
  collectionsEnabled: boolean
  /** `collection_homes` flag (epic #2091, #2102): the Collections tab is
   *  replaced by a My Collections app-bar icon opening the My Collections
   *  page. Off: tab and no icon, as before. */
  collectionHomesEnabled?: boolean
  onOpenInventory?: () => void
  inventoryActive?: boolean
  personalCollections?: boolean
  markersEnabled?: boolean
  /** Opens the AppBar Boards popover from the Boards & Markers button;
   *  without it (or on the Boards page) the button navigates to the page. */
  onBoardsMenu?: (anchor: HTMLElement) => void
  currentUser: {
    name: string
    email: string
    role: Role
    program_names: string[]
    group_names: string[]
    has_local_password?: boolean
    oidc_linked?: boolean
  }
  /** Announcement banner (built by App from the shared feed); rendered under the AppBar. */
  bannerSlot?: ReactNode
  // Profile popover
  profileOpen: boolean
  setProfileOpen: Dispatch<SetStateAction<boolean>>
  avatarRef: RefObject<HTMLButtonElement | null>
  openEditProfile: () => void
  onChangePassword?: () => void
  logout: () => void
  // Manage menu
  onOpenCategories: () => void
  onOpenPrograms: () => void
  onOpenGroups: () => void
  // Search
  onSearchOpen: () => void
  // Footer
  mode: 'light' | 'dark'
  frontendVersion: string | null
  backendVersion: string | null
  backupVersion: string | null
  onReportIssue: () => void
  /** Keep the footer dock (footer plus `footerDockSlot`) stuck to the
   *  viewport bottom while the page is taller than the viewport. */
  stickyFooter?: boolean
  /** Rendered inside the footer dock, directly above `FooterBar`, so it
   *  shares the footer's sticky position and moves with it on overscroll
   *  (the My collections sheet). */
  footerDockSlot?: ReactNode
  notificationSlot?: ReactNode
  /** Extra items rendered in the profile popover before Logout. */
  profileMenuExtras?: ReactNode
  // Children (main content)
  children: ReactNode
}

export default function AppShell(props: AppShellProps) {
  const {
    page,
    onTabChange,
    onHomeClick,
    canEditContent,
    canManageUsers,
    canViewPeople,
    collectionsEnabled,
    collectionHomesEnabled = false,
    onOpenInventory,
    inventoryActive = false,
    personalCollections = false,
    markersEnabled = false,
    onBoardsMenu,
    currentUser,
    bannerSlot,
    profileOpen,
    setProfileOpen,
    avatarRef,
    openEditProfile,
    onChangePassword,
    logout,
    onOpenCategories,
    onOpenPrograms,
    onOpenGroups,
    onSearchOpen,
    mode,
    frontendVersion,
    backendVersion,
    backupVersion,
    onReportIssue,
    stickyFooter = false,
    fillViewport = false,
    footerDockSlot,
    notificationSlot,
    profileMenuExtras,
    children,
  } = props
  const [manageMenuAnchor, setManageMenuAnchor] = useState<HTMLElement | null>(null)
  const [navDrawerOpen, setNavDrawerOpen] = useState(false)
  const [preferencesOpen, setPreferencesOpen] = useState(false)
  const theme = useTheme()
  // Collapse the nav tabs into a hamburger menu when the viewport is too
  // narrow to show them inline. Guarded by tab count so the universal tabs
  // (Home + Collections when enabled — the whole student layout) stay inline
  // instead of hiding behind a lone hamburger. Under collection homes the
  // Collections tab is gone and students reach collections from the app-bar
  // icon, so only Home remains.
  const isCompactViewport = useMediaQuery(theme.breakpoints.down('md'))
  const collectionsTabVisible = collectionsEnabled && !collectionHomesEnabled
  const galleryLabel = personalCollections ? 'Personal Collections' : 'Collections'
  const inventoryEnabled = collectionsEnabled && currentUser.role !== 'student' && !!onOpenInventory
  const navTabCount =
    1 +
    (collectionsTabVisible ? 1 : 0) +
    (canEditContent ? 2 : inventoryEnabled ? 1 : 0) +
    (canViewPeople ? 1 : 0) +
    (canManageUsers ? 1 : 0)
  const collapseNav = isCompactViewport && (navTabCount > 2 || inventoryEnabled)
  // Reset the breakpoint-specific menus on a viewport transition so a resize
  // round-trip doesn't leave one open against an unmounted trigger:
  //  - desktop → the drawer can't apply, so close it;
  //  - compact → the Manage tab (and its dropdown) unmount, so drop the stale
  //    anchor that would otherwise reopen the menu against a detached node.
  const isInitialViewportRun = useRef(true)
  useEffect(() => {
    // Skip the initial mount — state already matches the viewport. Only act on
    // an actual breakpoint transition.
    if (isInitialViewportRun.current) {
      isInitialViewportRun.current = false
      return
    }
    if (collapseNav) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear stale anchor after viewport collapse
      setManageMenuAnchor(null)
    } else {
      setNavDrawerOpen(false)
    }
  }, [collapseNav])
  const contentBg = page === 'people' || page === 'admin' ? getSurfaceVariant(mode) : undefined
  const groupColors = getGroupChipColors(mode)

  // The compact navigation menu consumes the shared navigation model so its
  // labels, order, icons, and role visibility stay aligned with future
  // navigation surfaces such as an AppBar or dedicated Drawer.
  const renderNavMenuItems = () => {
    const iconFor = (icon: NavigationIcon): ReactNode => {
      const icons: Record<NavigationIcon, ReactNode> = {
        home: <HomeIcon fontSize="small" />,
        collections: <CollectionsIcon fontSize="small" />,
        images: <PhotoLibraryIcon fontSize="small" />,
        categories: <FolderIcon fontSize="small" />,
        programs: <SchoolIcon fontSize="small" />,
        groups: <GroupsIcon fontSize="small" />,
        measurement: <StraightenIcon fontSize="small" />,
        people: <PeopleIcon fontSize="small" />,
        admin: <AdminPanelSettingsIcon fontSize="small" />,
      }
      return icons[icon]
    }
    const closeThen = (fn: () => void) => () => {
      setNavDrawerOpen(false)
      fn()
    }
    const makeItem = (item: ReturnType<typeof getNavigationItems>[number]) => {
      const handleClick = () => {
        if (item.id === 'home') {
          if (page === 'browse') {
            onHomeClick()
          } else {
            onTabChange('browse')
          }
        } else if (item.id === 'images') {
          onTabChange('manage')
        } else if (item.id === INVENTORY_PAGE) {
          onOpenInventory?.()
        } else if (item.id === 'categories') {
          onOpenCategories()
        } else if (item.id === 'programs') {
          onOpenPrograms()
        } else if (item.id === 'groups') {
          onOpenGroups()
        } else if (item.page) {
          onTabChange(item.page)
        }
      }

      const selected = inventoryActive ? item.id === INVENTORY_PAGE : item.page === page

      return (
        <MenuItem key={item.id} selected={selected} onClick={closeThen(handleClick)}>
          <ListItemIcon sx={{ minWidth: 36 }}>{iconFor(item.icon)}</ListItemIcon>
          <ListItemText>{item.label}</ListItemText>
        </MenuItem>
      )
    }

    const sections = new Map<string, ReactNode[]>()
    for (const item of getNavigationItems({
      canEditContent,
      canManageUsers,
      canViewPeople,
      collectionsEnabled,
      collectionHomesEnabled,
      inventoryEnabled,
    })) {
      const section = sections.get(item.section) ?? []
      section.push(makeItem(item))
      sections.set(item.section, section)
    }

    return Array.from(sections.values()).flatMap((items, index) => {
      if (index === 0) return items
      if (sections.size > 1 && index === 1) {
        return [
          <Divider key={`nav-divider-${index}`} />,
          <ListSubheader
            key="manage-header"
            sx={{
              bgcolor: 'transparent',
              lineHeight: '36px',
              textTransform: 'uppercase',
              letterSpacing: '0.14em',
              fontWeight: 700,
              fontSize: '0.875rem',
              color: 'text.secondary',
            }}
          >
            Manage
          </ListSubheader>,
          ...items,
        ]
      }
      return [<Divider key={`nav-divider-${index}`} />, ...items]
    })
  }

  return (
    <Box
      data-fill-viewport={fillViewport ? 'true' : undefined}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        ...(fillViewport
          ? {
              height: { md: '100dvh' },
              minHeight: { xs: '100vh', md: 'min-content' },
            }
          : { minHeight: '100vh' }),
      }}
    >
      {/* App bar */}
      <AppBar position="static" elevation={1}>
        <Toolbar>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.75,
              mr: 2,
            }}
          >
            {collapseNav && (
              <Tooltip title="Menu">
                <IconButton
                  edge="start"
                  onClick={() => setNavDrawerOpen(true)}
                  sx={{ color: 'inherit', mr: -1, ...appBarIconButtonSx }}
                  aria-label="Open navigation menu"
                  aria-haspopup="true"
                  aria-expanded={navDrawerOpen}
                >
                  <MenuIcon />
                </IconButton>
              </Tooltip>
            )}
            <Box component="img" src="/favicon.svg" alt="HRIV" sx={{ height: 32, width: 32 }} />
            <Typography variant="h6" component="h1">
              HRIV
            </Typography>
          </Box>
          {collapseNav ? (
            <Box sx={{ flexGrow: 1 }} />
          ) : (
            <Tabs
              // 'guide' has no AppBar tab — it opens via the notification menu;
              // 'boards' opens from its app-bar icon. Under collection homes
              // 'collections' is the My Collections page, also icon-opened.
              value={
                inventoryActive
                  ? 'manage-menu'
                  : page === 'guide' ||
                      page === 'measurement' ||
                      page === 'boards' ||
                      (page === 'collections' && collectionHomesEnabled)
                    ? false
                    : page
              }
              onChange={(_, v: Page) => {
                if (
                  v === 'browse' ||
                  v === 'collections' ||
                  v === 'manage' ||
                  v === 'people' ||
                  v === 'admin'
                ) {
                  onTabChange(v)
                }
              }}
              textColor="inherit"
              TabIndicatorProps={{
                style: { backgroundColor: 'white' },
              }}
              sx={{ flexGrow: 1 }}
            >
              <Tab
                label="Home"
                value="browse"
                onClick={() => {
                  // Only fire when already on browse (refresh/reset);
                  // otherwise Tabs onChange handles the page switch.
                  if (page === 'browse') {
                    onHomeClick()
                  }
                }}
              />
              {collectionsTabVisible && (
                // A real tab since #1629 — the Sequence/Synchronized sub-menu
                // became the page's Type filter facet. Removed once
                // collection homes replace it with the app-bar icon (#2102).
                <Tab
                  label="Collections"
                  value="collections"
                  onClick={() => {
                    // Re-click while already on collections (list or an open
                    // detail) resets to the list — the Home tab pattern.
                    if (page === 'collections') {
                      onTabChange('collections')
                    }
                  }}
                />
              )}
              {canEditContent && <Tab label="Images" value="manage" />}
              {(canEditContent || inventoryEnabled) && (
                <Tab
                  label="Manage"
                  // Menu trigger, not navigation — a sentinel string so the
                  // tab is never selected when Tabs intentionally uses
                  // `false` (no page selected, e.g. boards/My Collections).
                  value="manage-menu"
                  onClick={(e) => setManageMenuAnchor(e.currentTarget)}
                />
              )}
              {canViewPeople && <Tab label="People" value="people" />}
              {canManageUsers && <Tab label="Admin" value="admin" />}
            </Tabs>
          )}
          {!collapseNav && (
            <Menu
              anchorEl={manageMenuAnchor}
              open={Boolean(manageMenuAnchor)}
              onClose={() => setManageMenuAnchor(null)}
            >
              {canEditContent && (
                <MenuItem
                  onClick={() => {
                    setManageMenuAnchor(null)
                    onOpenCategories()
                  }}
                >
                  Categories
                </MenuItem>
              )}
              {inventoryEnabled && (
                <MenuItem
                  selected={inventoryActive}
                  onClick={() => {
                    setManageMenuAnchor(null)
                    onOpenInventory?.()
                  }}
                >
                  Collections
                </MenuItem>
              )}
              {canManageUsers && (
                <MenuItem
                  onClick={() => {
                    setManageMenuAnchor(null)
                    onOpenPrograms()
                  }}
                >
                  Programs
                </MenuItem>
              )}
              {canEditContent && (
                <MenuItem
                  onClick={() => {
                    setManageMenuAnchor(null)
                    onOpenGroups()
                  }}
                >
                  Groups
                </MenuItem>
              )}
              {canEditContent && (
                <MenuItem
                  selected={page === 'measurement'}
                  onClick={() => {
                    setManageMenuAnchor(null)
                    onTabChange('measurement')
                  }}
                >
                  Measurement review
                </MenuItem>
              )}
            </Menu>
          )}
          {collapseNav && (
            <Drawer anchor="left" open={navDrawerOpen} onClose={() => setNavDrawerOpen(false)}>
              <Box sx={{ width: 'min(82vw, 300px)', maxWidth: '100%' }} role="presentation">
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 1,
                    pl: 2,
                    pr: 1,
                    pt: 1.5,
                    pb: 1.5,
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Box
                      component="img"
                      src="/favicon.svg"
                      alt="HRIV"
                      sx={{ height: 32, width: 32 }}
                    />
                    <Typography variant="h6" component="span">
                      HRIV
                    </Typography>
                  </Box>
                  <Tooltip title="Close menu">
                    <IconButton
                      onClick={() => setNavDrawerOpen(false)}
                      aria-label="Close navigation menu"
                    >
                      <CloseIcon />
                    </IconButton>
                  </Tooltip>
                </Box>
                <Divider />
                <MenuList sx={{ pt: 1 }}>{renderNavMenuItems()}</MenuList>
              </Box>
            </Drawer>
          )}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: appBarClusterGap }}>
            <Tooltip title="Search">
              <IconButton
                onClick={onSearchOpen}
                sx={{ color: 'inherit', ...appBarIconButtonSx }}
                aria-label="Search"
              >
                <SearchIcon />
              </IconButton>
            </Tooltip>
            {collectionsEnabled && collectionHomesEnabled && (
              <Tooltip title={galleryLabel}>
                <IconButton
                  aria-label={galleryLabel}
                  onClick={() => onTabChange('collections')}
                  sx={{ color: 'inherit', ...appBarIconButtonSx }}
                >
                  <CollectionsIcon />
                </IconButton>
              </Tooltip>
            )}
            {markersEnabled && (
              <Tooltip title="Boards & Markers">
                <IconButton
                  aria-label="Boards & Markers"
                  aria-haspopup={onBoardsMenu && page !== 'boards' ? 'dialog' : undefined}
                  onClick={(event) =>
                    onBoardsMenu && page !== 'boards'
                      ? onBoardsMenu(event.currentTarget)
                      : onTabChange('boards')
                  }
                  sx={{ color: 'inherit', ...appBarIconButtonSx }}
                >
                  <SpaceDashboardOutlined />
                </IconButton>
              </Tooltip>
            )}
            {notificationSlot}
            <IconButton
              ref={avatarRef}
              onClick={() => setProfileOpen(true)}
              sx={{ p: 0, minWidth: 40, minHeight: 40 }}
            >
              <Avatar
                sx={{
                  ...appBarAvatarSx,
                  bgcolor: 'rgba(255,255,255,0.25)',
                  color: 'white',
                }}
              >
                {currentUser.name
                  .split(' ')
                  .map((w) => w[0])
                  .join('')
                  .toUpperCase()
                  .slice(0, 2)}
              </Avatar>
            </IconButton>
            <Popover
              open={profileOpen}
              // eslint-disable-next-line react-hooks/refs -- MUI Popover requires DOM element; ref is always populated before open=true
              anchorEl={avatarRef.current}
              onClose={() => setProfileOpen(false)}
              anchorOrigin={{
                vertical: 'bottom',
                horizontal: 'right',
              }}
              transformOrigin={{
                vertical: 'top',
                horizontal: 'right',
              }}
            >
              <Card data-testid="user-card" sx={{ minWidth: 240, maxWidth: 280 }}>
                <CardContent sx={{ '&:last-child': { pb: 1 } }}>
                  <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                    <UserName name={currentUser.name} role={currentUser.role} />
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {currentUser.email}
                  </Typography>
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ textTransform: 'capitalize' }}
                  >
                    {currentUser.role}
                  </Typography>
                  {currentUser.program_names.length > 0 && (
                    <Box
                      sx={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: 0.5,
                        mt: 0.5,
                      }}
                    >
                      {currentUser.program_names.map((name) => (
                        <Chip key={name} label={name} size="small" color="primary" />
                      ))}
                    </Box>
                  )}
                  {currentUser.group_names.length > 0 && (
                    <Box
                      sx={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: 0.5,
                        mt: 0.5,
                      }}
                    >
                      {currentUser.group_names.map((name) => (
                        <Chip
                          key={name}
                          label={name}
                          size="small"
                          sx={{
                            bgcolor: groupColors.solidBg,
                            color: groupColors.solidText,
                          }}
                        />
                      ))}
                    </Box>
                  )}
                  <Divider sx={{ mt: 1.5, mx: -2 }} />
                  <MenuList sx={{ mx: -2, py: 0 }}>
                    <MenuItem sx={{ py: 1.25 }} onClick={() => setPreferencesOpen(true)}>
                      <ListItemIcon sx={{ minWidth: 0, mr: 1.25 }}>
                        <TuneIcon fontSize="small" />
                      </ListItemIcon>
                      <ListItemText>Preferences</ListItemText>
                    </MenuItem>
                    {canManageUsers && (
                      <MenuItem sx={{ py: 1.25 }} onClick={() => openEditProfile()}>
                        <ListItemIcon sx={{ minWidth: 0, mr: 1.25 }}>
                          <ManageAccountsIcon fontSize="small" />
                        </ListItemIcon>
                        <ListItemText>Update</ListItemText>
                      </MenuItem>
                    )}
                    {currentUser.has_local_password &&
                      !currentUser.oidc_linked &&
                      onChangePassword && (
                        <MenuItem
                          sx={{ py: 1.25 }}
                          onClick={() => {
                            setProfileOpen(false)
                            onChangePassword()
                          }}
                        >
                          <ListItemIcon sx={{ minWidth: 0, mr: 1.25 }}>
                            <LockIcon fontSize="small" />
                          </ListItemIcon>
                          <ListItemText>Change password</ListItemText>
                        </MenuItem>
                      )}
                    {profileMenuExtras}
                    <MenuItem
                      sx={{ py: 1.25, color: 'primary.main' }}
                      onClick={() => {
                        setProfileOpen(false)
                        logout()
                      }}
                    >
                      <ListItemIcon sx={{ minWidth: 0, mr: 1.25, color: 'primary.main' }}>
                        <LogoutIcon fontSize="small" />
                      </ListItemIcon>
                      <ListItemText>Logout</ListItemText>
                    </MenuItem>
                  </MenuList>
                </CardContent>
              </Card>
              {/* Rendered inside the popover like AboutMenuItems' dialog, so the
                  popover must stay open until it closes. */}
              <PreferencesDialog
                open={preferencesOpen}
                onClose={() => {
                  setPreferencesOpen(false)
                  setProfileOpen(false)
                }}
              />
            </Popover>
          </Box>
        </Toolbar>
      </AppBar>

      {/* Announcement banner (#1838 policy: first live, unseen banner post) */}
      {bannerSlot && (
        <Box data-testid="announcement-banner" sx={{ bgcolor: contentBg, pt: 2.5 }}>
          <Container maxWidth={false} sx={{ px: { xs: 2, sm: 3, lg: '72px', xl: '120px' } }}>
            {bannerSlot}
          </Container>
        </Box>
      )}

      {/* Main content */}
      <CollectionDomainsContext.Provider value={personalCollections}>
        {children}
      </CollectionDomainsContext.Provider>

      {/* Footer dock: the footer and anything docked above it (the My
        collections sheet) form one in-flow block, so when the dock is
        sticky they stick together and rubber-band overscroll moves both. */}
      <Box
        data-testid="footer-dock"
        sx={{
          display: 'flex',
          flexDirection: 'column',
          flex: '0 0 auto',
          zIndex: (theme) => theme.zIndex.appBar,
          ...(stickyFooter ? { position: 'sticky', bottom: 0 } : { position: 'relative' }),
        }}
      >
        {footerDockSlot}
        <FooterBar
          canManageUsers={canManageUsers}
          frontendVersion={frontendVersion || undefined}
          backendVersion={backendVersion ?? undefined}
          backupVersion={backupVersion ?? undefined}
          onReportIssue={onReportIssue}
        />
      </Box>
    </Box>
  )
}
