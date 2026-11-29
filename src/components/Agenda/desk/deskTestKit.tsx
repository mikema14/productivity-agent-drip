import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import Sidebar from '../../Layout/Sidebar';

/** The desk's views, Refresh, Feedback, Step rules and Classic live in the sidebar (C5): render both side by side, as the app does. */
export function renderDesk(desk: ReactElement) {
  return render(<><Sidebar view="agenda" onNavigate={() => {}} />{desk}</>);
}
