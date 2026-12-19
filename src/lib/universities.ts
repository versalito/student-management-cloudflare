// Mã lưu trong hồ sơ, bao gồm các mã đã dùng từ phiên bản đầu.
const schoolsByRegion = {
  'Miền Bắc': {
    HAU: 'Đại học Kiến trúc Hà Nội',
    HUCE: 'Đại học Xây dựng Hà Nội',
    MTCN: 'Đại học Mỹ thuật Công nghiệp',
    NUAE: 'Đại học Sư phạm Nghệ thuật Trung ương',
    HNUE: 'Đại học Sư phạm Hà Nội',
    VNUFA: 'Đại học Mỹ thuật Việt Nam',
    HOU: 'Đại học Mở Hà Nội',
    'VNU-SIS': 'Trường Khoa học liên ngành và Nghệ thuật – ĐHQG Hà Nội',
    TLU: 'Đại học Thăng Long',
    HUST: 'Đại học Bách khoa Hà Nội',
    'VNU-UET': 'Đại học Công nghệ – ĐHQG Hà Nội',
    CMC: 'Đại học CMC',
    HAUI: 'Đại học Công nghiệp Hà Nội',
    HICT: 'Đại học Công nghiệp và Thương mại Hà Nội',
    EAUT: 'Đại học Công nghệ Đông Á',
    ICTU: 'Đại học Công nghệ Thông tin và Truyền thông – ĐH Thái Nguyên',
    DNU: 'Đại học Đại Nam',
    UTC: 'Đại học Giao thông vận tải',
    UHL: 'Đại học Hạ Long',
    DHHP: 'Đại học Hải Phòng',
    ETU: 'Đại học Hòa Bình',
    HVU: 'Đại học Hùng Vương – Phú Thọ',
    INTRACOM: 'Đại học Intracom',
    HUBT: 'Đại học Kinh doanh và Công nghệ Hà Nội',
    VNUF: 'Đại học Lâm nghiệp',
    'NTU-HN': 'Đại học Nguyễn Trãi',
    PDU: 'Đại học Phương Đông',
    'TDU-HD': 'Đại học Thành Đông',
    UNETI: 'Đại học Kinh tế – Kỹ thuật Công nghiệp',
    SKDA: 'Đại học Sân khấu – Điện ảnh Hà Nội',
    PTIT: 'Học viện Công nghệ Bưu chính Viễn thông',
  },
  'Miền Trung và Tây Nguyên': {
    DAU: 'Đại học Kiến trúc Đà Nẵng',
    DUT: 'Đại học Bách khoa – ĐH Đà Nẵng',
    UED: 'Đại học Sư phạm – ĐH Đà Nẵng',
    'UD-UTE': 'Đại học Sư phạm Kỹ thuật – ĐH Đà Nẵng',
    HUFA: 'Đại học Nghệ thuật – ĐH Huế',
    HUSC: 'Đại học Khoa học – ĐH Huế',
    MUCE: 'Đại học Xây dựng Miền Trung',
    DTU: 'Đại học Duy Tân',
    UDA: 'Đại học Đông Á',
    HDU: 'Đại học Hồng Đức',
    TBD: 'Đại học Thái Bình Dương',
    TUCST: 'Đại học Văn hóa, Thể thao và Du lịch Thanh Hóa',
    VINHUNI: 'Đại học Vinh',
    YU: 'Đại học Yersin Đà Lạt',
    UKH: 'Đại học Khánh Hòa',
  },
  'Miền Nam': {
    UAH: 'Đại học Kiến trúc TP.HCM',
    HCMUFA: 'Đại học Mỹ thuật TP.HCM',
    HCMUT: 'Đại học Bách khoa – ĐHQG TP.HCM',
    TDTU: 'Đại học Tôn Đức Thắng',
    VLU: 'Đại học Văn Lang',
    BDU: 'Đại học Bình Dương',
    CTU: 'Đại học Cần Thơ',
    DNTU: 'Đại học Công nghệ Đồng Nai',
    HCMUTE: 'Đại học Công nghệ Kỹ thuật TP.HCM',
    MIT: 'Đại học Công nghệ Miền Đông',
    STU: 'Đại học Công nghệ Sài Gòn',
    HUTECH: 'Đại học Công nghệ TP.HCM',
    IUH: 'Đại học Công nghiệp TP.HCM',
    MKU: 'Đại học Cửu Long',
    DTHU: 'Đại học Đồng Tháp',
    HSU: 'Đại học Hoa Sen',
    UEH: 'Đại học Kinh tế TP.HCM',
    UEF: 'Đại học Kinh tế – Tài chính TP.HCM',
    DNC: 'Đại học Nam Cần Thơ',
    NTTU: 'Đại học Nguyễn Tất Thành',
    UMT: 'Đại học Quản lý và Công nghệ TP.HCM',
    HIU: 'Đại học Quốc tế Hồng Bàng',
    SGU: 'Đại học Sài Gòn',
    TDU: 'Đại học Tây Đô',
    TDMU: 'Đại học Thủ Dầu Một',
    VGU: 'Đại học Việt Đức',
    MTU: 'Đại học Xây dựng Miền Tây',
    'SKDA-HCM': 'Đại học Sân khấu – Điện ảnh TP.HCM',
  },
  'Nhiều khu vực': {
    FPT: 'Đại học FPT',
    RMIT: 'Đại học RMIT Việt Nam',
  },
};

export const schoolNames = new Map(Object.values(schoolsByRegion).flatMap(group => Object.entries(group)));

export function schoolLabel(code?: string, custom?: string) {
  if (code === 'KHAC') return custom || 'Trường khác';
  if (!code) return custom || '—';
  const name = schoolNames.get(code);
  return name ? `${name} (${code})` : code;
}

// Tổ hợp có môn vẽ, gộp các ngành nghệ thuật, thiết kế và kiến trúc của từng trường.
// Đối chiếu thông báo tuyển sinh và bảng ngành 2026 của Cổng Hướng Nghiệp.
// Giữ tên các trường ngoài danh mục ở trên để đọc hồ sơ đã lưu.
const admissions: Record<string, string> = {
  HAU: 'V00 V01 V02 H00 H02',
  HUCE: 'V00 V01 V02 V06 V10 H00 H07',
  MTCN: 'H00 H07',
  NUAE: 'H00',
  HNUE: 'H01 H02',
  VNUFA: 'H00',
  HOU: 'V00 V01 V02 H00 H01 H06',
  'VNU-SIS': 'V00 V01 V02 V03 V06 V10 V11 H00 H02',
  TLU: 'H00 H01',
  HICT: 'V01 V05 H00 H06 H08 H09',
  UTC: 'V00 V01',
  DHHP: 'V01',
  ETU: 'V00 V01 H01 H02 H06 H07 H08',
  HVU: 'V10 V11 V12',
  INTRACOM: 'V00',
  HUBT: 'V00 V01 V02 V06 H00 H01 H06 H08',
  VNUF: 'V01 V06 H08',
  'NTU-HN': 'V00 V01 V02 V05 V06 H00 H01 H06 H08',
  PDU: 'V00 V01 V02 H00',
  DAU: 'V00 V01 V02 V03 V04 H00',
  DUT: 'V00 V01 V02',
  UED: 'H00 H07',
  'UD-UTE': 'V00 V01 V02',
  HUFA: 'H00',
  HUSC: 'V00 V01 V02 V12',
  MUCE: 'V00 V01',
  DTU: 'V00 V01 V02 V06',
  UDA: 'V00 V01 V02 V03 V04 H06',
  HDU: 'H00',
  TUCST: 'H00',
  VINHUNI: 'V01',
  YU: 'V00 V02 H01',
  UAH: 'V00 V01 V02 H01 H06',
  HCMUFA: 'H00',
  TDTU: 'V00 V01 V02 H00 H01 H02 H03 H06',
  VLU: 'V00 V01 H01 H02 H04 H06 H07 H08',
  CTU: 'V00 V01 V02 V03',
  HCMUTE: 'V00 V01 V02 V05 H01 H06 H08',
  HUTECH: 'V00 V01',
  DTHU: 'H00 H07',
  UEH: 'V00',
  DNC: 'V00 V01',
  NTTU: 'V01 H00 H01 H06',
  UMT: 'V03 V05 V06 H04 H06 H08',
  HIU: 'V00 V01 H01 H08',
  SGU: 'H00',
  TDMU: 'V00 V01 V02 V03 V04 V05 V06 V07 V08 V09',
};

export const regions = Object.entries(schoolsByRegion)
  .map(([name, schools]) => ({ name, codes: Object.keys(schools).filter(id => Object.hasOwn(admissions, id)) }))
  .filter(region => region.codes.length > 0);

const allCodes = [...new Set(Object.values(admissions).flatMap(list => list.split(' ')))].sort();

export function examCodes(school: string): string[] {
  if (!school || school === 'ALL' || school === 'KHAC') return allCodes;
  return Object.hasOwn(admissions, school) ? admissions[school].split(' ') : [];
}

export function examGroups(school: string) {
  const codes = examCodes(school);
  return ['V', 'H'].filter(group => codes.some(code => code.startsWith(group)));
}

export function isStudyTarget(school: string, block: string) {
  if (typeof school !== 'string' || typeof block !== 'string' || school === 'ALL') return false;
  const code = block.replace(/^KHOI_/, '');
  if (!code) return examCodes(school).length > 0;
  return code.length === 1 ? examGroups(school).includes(code) : examCodes(school).includes(code);
}

export function nextBlock(school: string, previous: string, required: boolean) {
  if (isStudyTarget(school === 'ALL' ? '' : school, previous) && previous) return previous;
  const groups = examGroups(school);
  const group = previous.replace(/^KHOI_/, '').charAt(0);
  if (groups.includes(group)) return 'KHOI_' + group;
  return required && groups.length ? 'KHOI_' + groups[0] : '';
}

export function blockLabel(value?: string) {
  if (!value) return '—';
  const code = value.replace(/^KHOI_/, '');
  return code.length === 1 ? 'Khối ' + code : code;
}
