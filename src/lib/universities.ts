// Mã lưu trong hồ sơ, bao gồm các mã đã dùng từ phiên bản đầu.
export const universities = {
  'Miền Bắc': {
    HAU: 'Đại học Kiến trúc Hà Nội',
    HUCE: 'Đại học Xây dựng Hà Nội',
    MTCN: 'Đại học Mỹ thuật Công nghiệp',
    NUAE: 'Đại học Sư phạm Nghệ thuật Trung ương',
    HNUE: 'Đại học Sư phạm Hà Nội',
    VNUFA: 'Đại học Mỹ thuật Việt Nam',
    HOU: 'Đại học Mở Hà Nội',
    'VNU-SIS': 'Trường Khoa học liên ngành và Nghệ thuật – ĐHQG Hà Nội',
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

export const schoolNames = new Map(Object.values(universities).flatMap(group => Object.entries(group)));

export function schoolLabel(code?: string, custom?: string) {
  if (code === 'KHAC') return custom || 'Trường khác';
  if (!code) return custom || '—';
  const name = schoolNames.get(code);
  return name ? `${name} (${code})` : code;
}

export const combinations: Record<string, string[]> = {
  V: '00 01 02 03 04 05 06 07 08 09 10 11 12 13'.split(' '),
  H: '00 01 02 03 04 05 06 07 08 09 10 11 12 13'.split(' '),
  A: '00 01 02 03 04 05 06 07'.split(' '),
  B: ['00', '03', '04', '08'],
  C: ['00', '01', '02', '03', '04', '14'],
  D: '01 02 03 06 07 09 10 11 14 15 26 27 28 29 30 33 34 35'.split(' '),
  K: ['00'],
  M: ['02', '03'],
  Q: ['00'],
  X: '01 02 03 04 05 06 07 08 10 21 23 25 26 27 56 59 70 71 74 75 78 79'.split(' '),
  Y: ['07'],
};

export function blockLabel(value?: string) {
  if (!value) return '—';
  const code = value.replace(/^KHOI_/, '');
  return code.length === 1 ? 'Khối ' + code : code;
}
