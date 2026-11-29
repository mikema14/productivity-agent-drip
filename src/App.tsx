import { useState, useEffect } from 'react';
import Sidebar from './components/Layout/Sidebar';
import type { ViewId } from './components/Layout/views';
import MainContent from './components/Layout/MainContent';
import Timer from './components/Timer/Timer';
import DailyLog from './components/DailyLog/DailyLog';
import Settings from './components/Settings/Settings';
import ProgressPage from './components/Progress/ProgressPage';
import AgendaView from './components/Agenda/AgendaView';
import CreateListModal from './components/Lists/CreateListModal';
import KickoffTakeover from './components/Kickoff/KickoffTakeover';
import TaskIdActions from './components/shared/TaskIdActions';
import { useListsStore } from './stores/listsStore';
import { useAgendaStore } from './components/Agenda/desk/agendaStore';
import { loadSessionCount, checkTimerHydration, cleanupTimerIntervals, setupMainTimerListeners } from './stores/timerStore';
import { useLogStore } from './stores/logStore';

function App() {
  const [currentView, setView] = useState<ViewId>('timer');
  // Plan is not a screen any more: its old ids (Now's "All today →") open the Overview as a board in the Agenda
  const setCurrentView = (view: ViewId) => {
    if (view === 'lists' || view === 'all-lists') {
      const agenda = useAgendaStore.getState();
      agenda.setView('overview');
      agenda.setOverviewMode('board');
      agenda.sendCommand('view');
      setView('agenda');
      return;
    }
    setView(view);
  };
  const [showCreateList, setShowCreateList] = useState(false);

  // Load session count and check for stuck timer states on mount
  useEffect(() => {
    loadSessionCount();
    checkTimerHydration();
    setupMainTimerListeners(); // Setup main process timer event listeners
  }, []);

  // Cleanup intervals on unmount
  useEffect(() => {
    return () => {
      console.log('App unmounting - cleaning up timer intervals');
      cleanupTimerIntervals();
    };
  }, []);

  // Restore log state on mount - load entries for the selected date
  useEffect(() => {
    const { selectedDate, loadDay } = useLogStore.getState();
    const dateToLoad = selectedDate || new Date().toISOString().split('T')[0];
    loadDay(dateToLoad);
  }, []);

  // Check for 6+ days without logging on startup
  useEffect(() => {
    const checkLastLog = async () => {
      try {
        if (window.timerAPI.getDaysSinceLastLog) {
          const days = await window.timerAPI.getDaysSinceLastLog();
          if (days !== null && days >= 6) {
            window.timerAPI.showNotification(
              'Time to Log Your Work',
              `It's been ${days} days since your last log. Don't forget to track your progress!`
            );
          }
        }
      } catch (error) {
        console.error('Failed to check last log date:', error);
      }
    };

    checkLastLog();
  }, []);

  const renderView = () => {
    switch (currentView) {
      case 'agenda':
        return <AgendaView onNavigate={setCurrentView} onCreateList={() => setShowCreateList(true)} />;
      case 'timer':
        return <Timer onNavigate={setCurrentView} />;
      case 'daily-log':
        return <DailyLog onNavigate={setCurrentView} />;
      case 'progress':
        return <ProgressPage />;
      case 'settings':
        return <Settings />;
      default:
        return <Timer onNavigate={setCurrentView} />;
    }
  };

  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar view={currentView} onNavigate={setCurrentView} />
      <MainContent>{renderView()}</MainContent>
      <KickoffTakeover />
      <TaskIdActions />
      {showCreateList && (
        <CreateListModal onClose={() => { setShowCreateList(false); useListsStore.getState().loadLists(); }} />
      )}
    </div>
  );
}

export default App;
