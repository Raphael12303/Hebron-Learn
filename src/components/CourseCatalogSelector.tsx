import { useMemo, useState } from 'react';
import { Check, X } from 'lucide-react';
import {
  COLLEGES_AND_DEPARTMENTS,
  LEVELS,
  type CourseItem,
} from '../shared/constants.ts';

interface CourseCatalogSelectorProps {
  courses: CourseItem[];
  selectedCourses: string[];
  onToggleCourse: (courseCode: string) => void;
  title?: string;
}

export function CourseCatalogSelector({
  courses,
  selectedCourses,
  onToggleCourse,
  title = 'Courses Taught',
}: CourseCatalogSelectorProps) {
  const [selectedLevel, setSelectedLevel] = useState<'all' | number>('all');
  const [selectedScope, setSelectedScope] = useState<string>('all'); // 'all' | 'General' | collegeName
  const [selectedDept, setSelectedDept] = useState<string>('all');

  const activeCollegeEntry = useMemo(
    () => COLLEGES_AND_DEPARTMENTS.find((c) => c.college === selectedScope) || null,
    [selectedScope]
  );

  const filteredCourses = useMemo(() => {
    return courses.filter((c) => {
      if (selectedLevel !== 'all' && c.level !== selectedLevel) return false;
      if (selectedScope === 'General') {
        return c.college === 'General' || c.department === 'General';
      }
      if (selectedScope !== 'all') {
        if (c.college !== selectedScope) return false;
        if (selectedDept !== 'all' && c.department !== selectedDept) return false;
      }
      return true;
    });
  }, [courses, selectedLevel, selectedScope, selectedDept]);

  function handleScopeChange(nextScope: string) {
    setSelectedScope(nextScope);
    if (nextScope === 'all' || nextScope === 'General') {
      setSelectedDept('all');
    } else {
      const found = COLLEGES_AND_DEPARTMENTS.find((c) => c.college === nextScope);
      setSelectedDept(found ? found.departments[0] : 'all');
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="block text-xs font-semibold text-slate-700">
          {title} ({selectedCourses.length} selected)
        </label>
        <span className="text-[11px] text-slate-500">
          Filter by Level &rarr; General / College &rarr; Department
        </span>
      </div>

      {/* Selected Courses Summary */}
      {selectedCourses.length > 0 && (
        <div className="flex flex-wrap gap-1.5 rounded-xl border border-blue-200 bg-blue-50/60 p-2.5">
          {selectedCourses.map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => onToggleCourse(code)}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-700 px-2.5 py-1 text-xs font-mono font-semibold text-white hover:bg-blue-800 transition-colors whitespace-nowrap"
              title={`Remove ${code}`}
            >
              {code}
              <X className="h-3 w-3" />
            </button>
          ))}
        </div>
      )}

      {/* Level -> General or College -> Department Cascade */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
            1. Level
          </label>
          <select
            value={selectedLevel}
            onChange={(e) =>
              setSelectedLevel(e.target.value === 'all' ? 'all' : Number(e.target.value))
            }
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-blue-600 focus:outline-none"
          >
            <option value="all">All Levels</option>
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {l} Level
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
            2. General or College
          </label>
          <select
            value={selectedScope}
            onChange={(e) => handleScopeChange(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-blue-600 focus:outline-none"
          >
            <option value="all">All (General & Colleges)</option>
            <option value="General">General (University-wide)</option>
            {COLLEGES_AND_DEPARTMENTS.map((c) => (
              <option key={c.college} value={c.college}>
                {c.college}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
            3. Department
          </label>
          {activeCollegeEntry ? (
            <select
              value={selectedDept}
              onChange={(e) => setSelectedDept(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-blue-600 focus:outline-none"
            >
              <option value="all">All Departments in College</option>
              {activeCollegeEntry.departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          ) : (
            <div className="rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-2 text-xs text-slate-500 truncate">
              {selectedScope === 'General' ? 'University-wide (General)' : 'Select a College first'}
            </div>
          )}
        </div>
      </div>

      {/* Matching Course Catalog Grid */}
      {filteredCourses.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-5 text-center text-xs text-slate-500">
          No courses in the catalog match this Level &amp; Department filter yet. Switch filters above or ask an administrator to add the course in <span className="font-mono">/admin</span>.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-0.5">
          {filteredCourses.map((c) => {
            const active = selectedCourses.includes(c.courseCode);
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => onToggleCourse(c.courseCode)}
                className={`flex items-start justify-between gap-2 rounded-xl border p-2.5 text-left transition-colors ${
                  active
                    ? 'border-blue-700 bg-blue-50 text-slate-900'
                    : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-blue-800">
                      {c.courseCode}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500">
                      {c.level}L
                    </span>
                  </div>
                  <div className="text-xs font-medium text-slate-900 truncate mt-0.5">
                    {c.courseTitle}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {c.college === 'General' ? 'General' : c.department}
                  </div>
                </div>
                <span
                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                    active
                      ? 'border-blue-700 bg-blue-700 text-white'
                      : 'border-slate-300 bg-white text-transparent'
                  }`}
                >
                  <Check className="h-3 w-3" />
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
