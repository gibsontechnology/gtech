import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CourseLanguageSelect, flattenCourseSections, useCourseTranslation } from '../app/components/course/CourseTranslations';
import { TranslatedLesson } from '../app/components/course/LessonAccessibility';
import { api } from '../app/utils/api';
import { CourseDetail } from '../app/pages/courses/course-detail';
import { useAuthStore } from '../app/store/authStore';
import { MemoryRouter, Route, Routes } from 'react-router';

vi.mock('../app/utils/api',()=>({api:{get:vi.fn()}}));

function Learner() {
  const options=useCourseTranslation('demo');
  return <>
    <CourseLanguageSelect {...options} />
    <h1 lang={options.translation?.language}>{options.translation?.title ?? 'Original course'}</h1>
    <TranslatedLesson rows={[{language:'fr',language_name:'French',translated_title:'La leçon',
      translated_notes:'Les notes',captions:null,transcript:''}]} title="The lesson"
      key={options.translation?.language ?? ''} preferredLanguage={options.translation?.language} />
  </>;
}

it('remembers language preferences and uses authored lesson translations',async()=>{
  localStorage.clear();
  vi.mocked(api.get).mockResolvedValue([{language:'fr',language_name:'French',title:'Le cours',section_titles:{}}]);
  const first=render(<Learner />);
  const select=await screen.findByRole('combobox',{name:'Course language'});
  fireEvent.change(select,{target:{value:'fr'}});
  expect(screen.getByRole('heading',{name:'Le cours'})).toHaveAttribute('lang','fr');
  expect(screen.getByRole('heading',{name:'La leçon'})).toBeInTheDocument();
  first.unmount();
  render(<Learner />);
  expect(await screen.findByRole('heading',{name:'Le cours'})).toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox',{name:'Course language'}),{target:{value:''}});
  expect(screen.getByRole('heading',{name:'Original course'})).toBeInTheDocument();
});

it('retains nested sections in the learner outline',()=>{
  type Section={id:string;sub_sections?:Section[]};
  const sections:Section[]=[{id:'intro',sub_sections:[{id:'work',sub_sections:[{id:'practice'}]}]},{id:'review'}];
  expect(flattenCourseSections(sections).map(section=>section.id)).toEqual(['intro','work','practice','review']);
});

it('opens a named access dialog and exposes subsection lesson links to the keyboard',async()=>{
  const course={id:'demo',title:'Course overview',is_private:true,is_free:true,is_published:true,
    price:0,level:'beginner',sections:[{id:'root',title:'Introduction',lessons:[],sub_sections:[
      {id:'nested',title:'Workshop',lessons:[{id:'preview',title:'Try it',is_preview:true,lesson_type:'text'}]},
    ]}]};
  useAuthStore.setState({user:{id:'learner'} as ReturnType<typeof useAuthStore.getState>['user'],accessToken:'test'});
  vi.mocked(api.get).mockImplementation(async path => {
    if(path==='/courses/demo') return course;
    if(path.endsWith('/ratings/summary')) return {rating_count:0};
    if(path.endsWith('/ratings/me')) return null;
    return [];
  });
  render(<MemoryRouter initialEntries={['/courses/demo']}><Routes>
    <Route path="/courses/:courseId" element={<CourseDetail />} />
  </Routes></MemoryRouter>);
  await screen.findByRole('heading',{name:'Course overview'});
  fireEvent.click(screen.getByRole('button',{name:/Workshop/}));
  expect(screen.getByRole('link',{name:/Try it/})).toHaveAttribute('href','/courses/demo/learn/preview');
  fireEvent.click(screen.getByRole('button',{name:'Enroll for Free'}));
  expect(screen.getByRole('dialog',{name:'Private Course'})).toBeInTheDocument();
  expect(screen.getByRole('textbox',{name:'Access code'})).toHaveFocus();
  fireEvent.keyDown(document.activeElement ?? document.body,{key:'Escape'});
  expect(screen.queryByRole('dialog',{name:'Private Course'})).toBeNull();
});
